/// <reference path="./node-env.d.ts" />
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASHLING_DEBUT_BY_TIDE,
  EXPANSION_ASHLING_BY_ID,
  EXPANSION_ELITE_VARIANTS,
} from '../../src/data/ashlingsExpansion.ts';
import { META_GATED_CARD_IDS } from '../../src/meta/catalog.ts';
import { ALL_IMPLEMENTED_UPGRADE_CARDS } from '../../src/sim/upgrades.ts';
import { createBotPolicyRuntime } from './bot-policy.ts';
import { MIN_VALID_SCREENSHOT_BYTES } from './cdp.ts';
import type {
  BossEncounterRecord,
  CdpHeapTimelineSample,
  ChromeFramePace,
  DeterminismMismatch,
  DifficultyGateAlarm,
  DifficultyGateAlarmCode,
  DifficultyGateEvaluation,
  HeapSummary,
  HeapSummarySource,
  NearDefenseLineAsher,
  PercentileStats,
  PhaserBuildMode,
  PlaytestDeathContext,
  PlaytestGameplayMetrics,
  PlaytestMode,
  PlaytestRunReport,
  PlaytestSimPhase,
  PolicyPairGateAlarm,
  PolicyPairGateEvaluation,
  TideTimelineEntry,
  UpgradePickRecord,
} from './types.ts';

const MAX_ENDLESS_TIDE_CAP = 1000;
const CACHED_BOT_POLICY_RUNTIME = createBotPolicyRuntime();
const EXPECTED_DUMB_POLICY_VERSION = CACHED_BOT_POLICY_RUNTIME.getPolicyVersion('dumb');
const EXPECTED_TACTICAL_POLICY_VERSION = CACHED_BOT_POLICY_RUNTIME.getPolicyVersion('tactical');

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

function pickPercentile(sorted: readonly number[] | Float64Array, percentile: number): number {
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
  if (isSafePlainArray(samples)) {
    for (let i = 0; i < samples.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(samples, i)) {
        continue;
      }
      const v: unknown = samples[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        safeAppendArray(finite, v);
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

export const DEFAULT_P50_WARN_THRESHOLD_RATIO = 0.15;
export const DEFAULT_TAIL_P95_WARN_THRESHOLD_RATIO = 0.25;
export const DEFAULT_TAIL_P99_WARN_THRESHOLD_RATIO = 0.35;
const MAX_COMPARABLE_COMBAT_FPS_SPREAD_RATIO = 0.35;
const MAX_COMPARABLE_COMBAT_RAF_P50_SPREAD_RATIO = 0.35;
const MAX_COMPARABLE_COMBAT_RAF_COUNT_RATIO = 1.5;
const MAX_COMPARABLE_COMBAT_RAF_TAIL_RATIO = 2.5;
const MIN_COMPARABLE_COMBAT_RAF_P95_DELTA_MS = 10;
const MIN_COMPARABLE_COMBAT_RAF_P99_DELTA_MS = 15;
const MIN_COMPARABLE_COMBAT_RAF_TAIL_DENOM_MS = 0.5;
const PHASER_SLIM_HASH_HEX_REGEX = /^[0-9a-f]{16}$/;

const VALID_PLAYTEST_SIM_PHASES: ReadonlySet<string> = new Set<PlaytestSimPhase>([
  'combat',
  'intermission',
  'upgrade',
  'boss_intro',
  'victory',
  'defeat',
]);

const VALID_DIFFICULTY_GATE_ALARM_CODES: ReadonlySet<string> = new Set<DifficultyGateAlarmCode>([
  'dumb_no_damage_past_t10',
  'dumb_zero_damage_t1_t9',
  'dumb_low_pressure_t1_t9',
  'dumb_low_pressure_t1_t10',
  'dumb_cleared_t15',
  'dumb_cleared_t20',
  'tactical_died_before_t8',
]);

export interface ComparableMultiRunSpreadOptions {
  readonly tailP95WarnThresholdRatio?: number;
  readonly tailP99WarnThresholdRatio?: number;
  readonly allowReducedMotion?: boolean;
}

export interface ComparableSpreadThresholds {
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

function isValidPositiveThresholdRatio(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

interface ComparableSpreadOptionsSnapshot {
  readonly provided: boolean;
  readonly validPlainRecord: boolean;
  readonly invalidKind: string;
  readonly tailP95WarnThresholdRatio: SafeOwnPropRead;
  readonly tailP99WarnThresholdRatio: SafeOwnPropRead;
  readonly allowReducedMotion: SafeOwnPropRead;
}

const MISSING_OWN_PROP_READ: SafeOwnPropRead = Object.freeze({
  present: false,
  value: undefined,
  threw: false,
});

function snapshotComparableSpreadOptions(
  options: unknown,
  includeAllowReducedMotion: boolean,
): ComparableSpreadOptionsSnapshot {
  if (options === undefined) {
    return {
      provided: false,
      validPlainRecord: false,
      invalidKind: 'undefined',
      tailP95WarnThresholdRatio: MISSING_OWN_PROP_READ,
      tailP99WarnThresholdRatio: MISSING_OWN_PROP_READ,
      allowReducedMotion: MISSING_OWN_PROP_READ,
    };
  }
  if (!isPlainSubRecord(options)) {
    const invalidKind =
      options === null ? 'null' : safeIsArray(options) ? 'array' : typeof options;
    return {
      provided: true,
      validPlainRecord: false,
      invalidKind,
      tailP95WarnThresholdRatio: MISSING_OWN_PROP_READ,
      tailP99WarnThresholdRatio: MISSING_OWN_PROP_READ,
      allowReducedMotion: MISSING_OWN_PROP_READ,
    };
  }
  return {
    provided: true,
    validPlainRecord: true,
    invalidKind: 'object',
    tailP95WarnThresholdRatio: readOwnPropSafe(options, 'tailP95WarnThresholdRatio'),
    tailP99WarnThresholdRatio: readOwnPropSafe(options, 'tailP99WarnThresholdRatio'),
    allowReducedMotion: includeAllowReducedMotion
      ? readOwnPropSafe(options, 'allowReducedMotion')
      : MISSING_OWN_PROP_READ,
  };
}

function resolveComparableSpreadThresholdsFromSnapshot(
  warnThresholdRatio: number,
  optSnap: ComparableSpreadOptionsSnapshot,
): ComparableSpreadThresholds {
  const p50 = isValidPositiveThresholdRatio(warnThresholdRatio)
    ? warnThresholdRatio
    : DEFAULT_P50_WARN_THRESHOLD_RATIO;
  const defaultP95 = Math.max(p50, DEFAULT_TAIL_P95_WARN_THRESHOLD_RATIO);
  const optP95Prop = optSnap.tailP95WarnThresholdRatio;
  const p95 =
    optSnap.validPlainRecord &&
    optP95Prop.present &&
    !optP95Prop.threw &&
    isValidPositiveThresholdRatio(optP95Prop.value)
      ? optP95Prop.value
      : defaultP95;
  const defaultP99 = Math.max(p50, p95, DEFAULT_TAIL_P99_WARN_THRESHOLD_RATIO);
  const optP99Prop = optSnap.tailP99WarnThresholdRatio;
  const p99 =
    optSnap.validPlainRecord &&
    optP99Prop.present &&
    !optP99Prop.threw &&
    isValidPositiveThresholdRatio(optP99Prop.value)
      ? optP99Prop.value
      : defaultP99;
  return { p50, p95, p99 };
}

export function resolveComparableSpreadThresholds(
  warnThresholdRatio = DEFAULT_P50_WARN_THRESHOLD_RATIO,
  options?: ComparableMultiRunSpreadOptions,
): ComparableSpreadThresholds {
  const optSnap = snapshotComparableSpreadOptions(options, false);
  return resolveComparableSpreadThresholdsFromSnapshot(warnThresholdRatio, optSnap);
}

function validateComparableSpreadThresholdOverridesFromSnapshot(
  warnThresholdRatio: unknown,
  optSnap: ComparableSpreadOptionsSnapshot,
  resolved: ComparableSpreadThresholds,
): string[] {
  const issues: string[] = [];
  if (!isValidPositiveThresholdRatio(warnThresholdRatio)) {
    safeAppendArray(
      issues,
      `invalid warnThresholdRatio override: expected a positive finite number (got ${formatSafeValue(warnThresholdRatio)})`,
    );
  }
  if (optSnap.provided) {
    if (!optSnap.validPlainRecord) {
      safeAppendArray(
        issues,
        `invalid comparable spread options: expected a plain object (got ${optSnap.invalidKind})`,
      );
    } else {
      const optP95Prop = optSnap.tailP95WarnThresholdRatio;
      if (optP95Prop.threw) {
        safeAppendArray(
          issues,
          'invalid options.tailP95WarnThresholdRatio override: expected a positive finite number (got <thrown>)',
        );
      } else if (
        optP95Prop.present &&
        optP95Prop.value !== undefined &&
        !isValidPositiveThresholdRatio(optP95Prop.value)
      ) {
        safeAppendArray(
          issues,
          `invalid options.tailP95WarnThresholdRatio override: expected a positive finite number (got ${formatSafeValue(optP95Prop.value)})`,
        );
      }
      const optP99Prop = optSnap.tailP99WarnThresholdRatio;
      if (optP99Prop.threw) {
        safeAppendArray(
          issues,
          'invalid options.tailP99WarnThresholdRatio override: expected a positive finite number (got <thrown>)',
        );
      } else if (
        optP99Prop.present &&
        optP99Prop.value !== undefined &&
        !isValidPositiveThresholdRatio(optP99Prop.value)
      ) {
        safeAppendArray(
          issues,
          `invalid options.tailP99WarnThresholdRatio override: expected a positive finite number (got ${formatSafeValue(optP99Prop.value)})`,
        );
      }
      const optAllowRmProp = optSnap.allowReducedMotion;
      if (optAllowRmProp.threw) {
        safeAppendArray(
          issues,
          'invalid options.allowReducedMotion override: expected a boolean (got <thrown>)',
        );
      } else if (
        optAllowRmProp.present &&
        optAllowRmProp.value !== undefined &&
        typeof optAllowRmProp.value !== 'boolean'
      ) {
        safeAppendArray(
          issues,
          `invalid options.allowReducedMotion override: expected a boolean (got ${formatSafeValue(optAllowRmProp.value)})`,
        );
      }
    }
  }
  if (resolved.p95 < resolved.p50) {
    safeAppendArray(
      issues,
      `inverted variance threshold overrides: p95 (${resolved.p95}) < p50 (${resolved.p50})`,
    );
  }
  if (resolved.p99 < resolved.p95) {
    safeAppendArray(
      issues,
      `inverted variance threshold overrides: p99 (${resolved.p99}) < p95 (${resolved.p95})`,
    );
  }
  return issues;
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
  readonly p50HighVarianceWarning: boolean;
  readonly tailHighVarianceWarning: boolean;
  readonly thresholds?: ComparableSpreadThresholds;
  readonly simActiveSpread?: MultiRunSpreadEvaluation;
  readonly tailSpread?: {
    readonly p95: MultiRunSpreadEvaluation;
    readonly p99: MultiRunSpreadEvaluation;
  };
  readonly simActiveTailSpread?: {
    readonly p95: MultiRunSpreadEvaluation;
    readonly p99: MultiRunSpreadEvaluation;
  };
}

function evaluateFloat64MultiRunSpread(
  sampleBuf: Float64Array,
  sampleCount: number,
  warnThresholdRatio: number,
): MultiRunSpreadEvaluation {
  if (sampleCount <= 0) {
    return {
      count: 0,
      min: 0,
      median: 0,
      max: 0,
      spreadRatio: 0,
      highVarianceWarning: false,
    };
  }
  const sorted = sampleBuf.subarray(0, sampleCount).sort();
  const minRaw = sorted[0] ?? 0;
  const maxRaw = sorted[sampleCount - 1] ?? 0;
  const medianRaw = pickPercentile(sorted, 50);
  const hasNegative = minRaw < 0;
  const hasNonPositive = minRaw <= 0;
  let rawSpreadRatio: number;
  let spreadRatio: number;
  if (medianRaw > 0) {
    const diff = maxRaw - minRaw;
    rawSpreadRatio = Number.isFinite(diff)
      ? diff / medianRaw
      : maxRaw / medianRaw - minRaw / medianRaw;
    spreadRatio = Number.isFinite(rawSpreadRatio)
      ? roundMetric(rawSpreadRatio, 4)
      : Number.POSITIVE_INFINITY;
  } else if (sampleCount >= 2 && maxRaw > minRaw) {
    rawSpreadRatio = Number.POSITIVE_INFINITY;
    spreadRatio = Number.POSITIVE_INFINITY;
  } else {
    rawSpreadRatio = 0;
    spreadRatio = 0;
  }
  const safeThreshold =
    Number.isFinite(warnThresholdRatio) && warnThresholdRatio >= 0 ? warnThresholdRatio : 0.15;
  return {
    count: sampleCount,
    min: roundMetric(minRaw, 3),
    median: roundMetric(medianRaw, 3),
    max: roundMetric(maxRaw, 3),
    spreadRatio,
    highVarianceWarning:
      hasNegative ||
      (sampleCount >= 2 &&
        (hasNonPositive ||
          !Number.isFinite(rawSpreadRatio) ||
          rawSpreadRatio > safeThreshold)),
  };
}

/**
 * [R40-9 / R42-4 / R111-4A / R114-3] Evaluates intra-build multi-run dispersion (`(max - min) / median`) so
 * high-variance benchmark series (>15% by default) and corrupted negative / non-positive / zero-median
 * samples are flagged instead of silently reported as 0% variance, while collecting into Float64Array
 * to stay immune to Object/Array.prototype["0"] pollution, Proxy traps, and sparse-array DoS.
 */
export function evaluateMultiRunSpread(
  samples: readonly number[],
  warnThresholdRatio = 0.15,
): MultiRunSpreadEvaluation {
  let sampleBuf = new Float64Array(8);
  let sampleCount = 0;
  const appendFiniteSample = (value: unknown): void => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return;
    }
    if (sampleCount === sampleBuf.length) {
      const nextBuf = new Float64Array(sampleBuf.length * 2);
      nextBuf.set(sampleBuf);
      sampleBuf = nextBuf;
    }
    sampleBuf[sampleCount] = value;
    sampleCount += 1;
  };
  const samplesLen =
    safeIsArray(samples) && !isNodeUtilExoticObjectSafe(samples) && isPlainArraySafe(samples)
      ? safeArrayLength(samples)
      : null;
  if (samplesLen !== null && samplesLen > 0) {
    if (samplesLen <= 1024) {
      for (let i = 0; i < samplesLen; i += 1) {
        try {
          if (!Object.prototype.hasOwnProperty.call(samples, i)) {
            continue;
          }
          appendFiniteSample(samples[i]);
        } catch {
          continue;
        }
      }
    } else {
      let ownKeys: string[] = [];
      try {
        ownKeys = Object.getOwnPropertyNames(samples);
      } catch {
        ownKeys = [];
      }
      const samplesRec = samples as unknown as Record<string, unknown>;
      for (let k = 0; k < ownKeys.length; k += 1) {
        if (!Object.prototype.hasOwnProperty.call(ownKeys, k)) {
          continue;
        }
        const key = ownKeys[k];
        if (typeof key !== 'string' || !isCanonicalArrayIndexKey(key, samplesLen)) {
          continue;
        }
        const prop = readOwnPropSafe(samplesRec, key);
        if (prop.present && !prop.threw) {
          appendFiniteSample(prop.value);
        }
      }
    }
  }
  return evaluateFloat64MultiRunSpread(sampleBuf, sampleCount, warnThresholdRatio);
}

const MAX_CHROME_FLAGS_LENGTH = 4096;

function countOwnArrayIndexKeys(arr: readonly unknown[], len: number): number | null {
  let ownKeys: string[];
  try {
    ownKeys = Object.getOwnPropertyNames(arr);
  } catch {
    return null;
  }
  let ownIndexCount = 0;
  for (let k = 0; k < ownKeys.length; k += 1) {
    if (!Object.prototype.hasOwnProperty.call(ownKeys, k)) {
      continue;
    }
    const key = ownKeys[k];
    if (typeof key === 'string' && isCanonicalArrayIndexKey(key, len)) {
      ownIndexCount += 1;
    }
  }
  return ownIndexCount;
}

function hasValidChromeFlags(flags: unknown): flags is readonly string[] {
  if (!safeIsArray(flags) || isNodeUtilExoticObjectSafe(flags) || !isPlainArraySafe(flags)) {
    return false;
  }
  const len = safeArrayLength(flags);
  if (len === null || len === 0 || len > MAX_CHROME_FLAGS_LENGTH) {
    return false;
  }
  const ownIndexCount = countOwnArrayIndexKeys(flags, len);
  if (ownIndexCount === null || ownIndexCount !== len) {
    return false;
  }
  for (let i = 0; i < len; i += 1) {
    try {
      if (!Object.prototype.hasOwnProperty.call(flags, i)) {
        return false;
      }
      const flag: unknown = flags[i];
      if (typeof flag !== 'string' || flag.trim().length === 0 || flag !== flag.trim()) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function hasValidViewportBacking(viewport: unknown): boolean {
  if (!isPlainSubRecord(viewport)) {
    return false;
  }
  const width = readOwnField(viewport, 'width');
  const height = readOwnField(viewport, 'height');
  const dpr = readOwnField(viewport, 'dpr');
  const backingWidth = readOwnField(viewport, 'backingWidth');
  const backingHeight = readOwnField(viewport, 'backingHeight');
  const textResolution = readOwnField(viewport, 'textResolution');
  return (
    typeof width === 'number' &&
    Number.isFinite(width) &&
    width > 0 &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    height > 0 &&
    typeof dpr === 'number' &&
    Number.isFinite(dpr) &&
    dpr > 0 &&
    typeof backingWidth === 'number' &&
    Number.isFinite(backingWidth) &&
    backingWidth > 0 &&
    typeof backingHeight === 'number' &&
    Number.isFinite(backingHeight) &&
    backingHeight > 0 &&
    typeof textResolution === 'number' &&
    Number.isFinite(textResolution) &&
    textResolution > 0
  );
}

function hasOwnField(obj: unknown, key: string): boolean {
  if (!isPlainObject(obj)) {
    return false;
  }
  try {
    return Object.prototype.hasOwnProperty.call(obj, key);
  } catch {
    return false;
  }
}

function readOwnField(obj: unknown, key: string): unknown {
  if (!isPlainObject(obj)) {
    return undefined;
  }
  try {
    return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
  } catch {
    return undefined;
  }
}

export function readOwnExactNonBlankString(obj: unknown, key: string): string | null {
  if (!isPlainObject(obj) || !Object.prototype.hasOwnProperty.call(obj, key)) {
    return null;
  }
  const val = obj[key];
  return typeof val === 'string' && val.trim().length > 0 && val === val.trim() ? val : null;
}

function isValidOwnNullableNonBlankString(obj: unknown, key: string): boolean {
  if (!hasOwnField(obj, key)) {
    return false;
  }
  const val = (obj as Record<string, unknown>)[key];
  return (
    val === null || (typeof val === 'string' && val.trim().length > 0 && val === val.trim())
  );
}

function isValidOwnStartTide(obj: unknown, key: string): boolean {
  if (!hasOwnField(obj, key)) {
    return false;
  }
  const val = (obj as Record<string, unknown>)[key];
  return (
    val === null ||
    (typeof val === 'number' && Number.isInteger(val) && val >= 2 && val <= 20)
  );
}

function isValidUnlockedCount(value: unknown): boolean {
  return value === null || isValidNonNegativeInt(value);
}

function isValidChromeFramePace(value: unknown): value is ChromeFramePace {
  return value === 'fast' || value === 'uncapped' || value === 'vsync';
}

function isValidPhaserBuildMode(value: unknown): value is PhaserBuildMode {
  return value === 'slim' || value === 'full';
}

function isValidPhaserSlimHash(value: unknown): value is string | null {
  return (
    value === null ||
    value === 'missing' ||
    value === 'full' ||
    (typeof value === 'string' && PHASER_SLIM_HASH_HEX_REGEX.test(value))
  );
}

function readOwnPhaserSlimHash(env: unknown): {
  readonly present: boolean;
  readonly valid: boolean;
  readonly value: string | null | undefined;
  readonly raw: unknown;
} {
  if (!isPlainObject(env)) {
    return { present: false, valid: false, value: undefined, raw: undefined };
  }
  if (!Object.prototype.hasOwnProperty.call(env, 'phaserSlimHash')) {
    return { present: false, valid: true, value: undefined, raw: undefined };
  }
  const raw = env['phaserSlimHash'];
  if (raw === undefined) {
    return { present: false, valid: true, value: undefined, raw: undefined };
  }
  if (isValidPhaserSlimHash(raw)) {
    return { present: true, valid: true, value: raw, raw };
  }
  return { present: true, valid: false, value: undefined, raw };
}

function validatePhaserSlimHashModeCoupling(
  phaserMode: unknown,
  phaserSlimHashMeta: ReturnType<typeof readOwnPhaserSlimHash>,
  hasValidGameTreeHash: boolean,
): string | null {
  if (
    !phaserSlimHashMeta.present ||
    !phaserSlimHashMeta.valid ||
    phaserSlimHashMeta.value === null ||
    phaserSlimHashMeta.value === undefined
  ) {
    return null;
  }
  const hashVal = phaserSlimHashMeta.value;
  if (phaserMode === 'full') {
    if (hashVal !== 'full') {
      return `environment.phaserSlimHash=${formatSafeValue(hashVal)} (must be "full" when environment.phaserMode=full)`;
    }
    return null;
  }
  if (phaserMode === 'slim') {
    if (hashVal === 'full') {
      return 'environment.phaserSlimHash="full" is invalid when environment.phaserMode=slim';
    }
    if (hasValidGameTreeHash && !PHASER_SLIM_HASH_HEX_REGEX.test(hashVal)) {
      return `environment.phaserSlimHash=${formatSafeValue(hashVal)} (must be 16-hex /^[0-9a-f]{16}$/ when environment.phaserMode=slim and environment.gameTreeHash is present)`;
    }
  }
  return null;
}

function isValidViteReusePath(
  value: unknown,
): value is 'spawned' | 'preexisting' | 'live-poll' | 'early-exit' {
  return (
    value === 'spawned' ||
    value === 'preexisting' ||
    value === 'live-poll' ||
    value === 'early-exit'
  );
}

function readOwnViteReusePath(env: unknown): {
  readonly present: boolean;
  readonly valid: boolean;
  readonly value: 'spawned' | 'preexisting' | 'live-poll' | 'early-exit' | undefined;
  readonly raw: unknown;
} {
  if (!isPlainObject(env)) {
    return { present: false, valid: false, value: undefined, raw: undefined };
  }
  if (!Object.prototype.hasOwnProperty.call(env, 'viteReusePath')) {
    return { present: false, valid: true, value: undefined, raw: undefined };
  }
  const raw = env['viteReusePath'];
  if (raw === undefined) {
    return { present: false, valid: true, value: undefined, raw: undefined };
  }
  if (isValidViteReusePath(raw)) {
    return { present: true, valid: true, value: raw, raw };
  }
  return { present: true, valid: false, value: undefined, raw };
}

function readOwnViewportMobile(
  viewport: unknown,
): { readonly valid: boolean; readonly value: boolean; readonly raw: unknown } {
  if (!isPlainObject(viewport)) {
    return { valid: false, value: false, raw: undefined };
  }
  if (!Object.prototype.hasOwnProperty.call(viewport, 'mobile')) {
    return { valid: true, value: false, raw: undefined };
  }
  const raw = viewport['mobile'];
  if (raw === undefined) {
    return { valid: true, value: false, raw: undefined };
  }
  if (typeof raw === 'boolean') {
    return { valid: true, value: raw, raw };
  }
  return { valid: false, value: false, raw };
}

function readOwnReducedMotion(env: unknown): {
  readonly present: boolean;
  readonly valid: boolean;
  readonly value: boolean | undefined;
  readonly raw: unknown;
} {
  if (!isPlainObject(env)) {
    return { present: false, valid: false, value: undefined, raw: undefined };
  }
  if (!Object.prototype.hasOwnProperty.call(env, 'reducedMotion')) {
    return { present: false, valid: true, value: undefined, raw: undefined };
  }
  const raw = env['reducedMotion'];
  if (typeof raw === 'boolean') {
    return { present: true, valid: true, value: raw, raw };
  }
  return { present: true, valid: false, value: undefined, raw };
}

function isValidMobileUserAgentString(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed !== value) {
    return false;
  }
  // Reject desktop-first UA tokens that Phaser Device.os classifies as desktop (MultiPipeline).
  if (/Windows|CrOS/.test(trimmed)) {
    return false;
  }
  if (/Mac OS/.test(trimmed) && !/like Mac OS/.test(trimmed)) {
    return false;
  }
  if (/Linux/.test(trimmed) && !/Android/.test(trimmed)) {
    return false;
  }
  return /\b(?:Android|iPhone|iPad|iPod|Mobile)\b/i.test(trimmed);
}

function readOwnMobileUserAgent(
  env: unknown,
  isMobile: boolean,
): {
  readonly present: boolean;
  readonly valid: boolean;
  readonly value: string | null | undefined;
  readonly raw: unknown;
} {
  if (!isPlainObject(env)) {
    return { present: false, valid: false, value: undefined, raw: undefined };
  }
  if (!Object.prototype.hasOwnProperty.call(env, 'mobileUserAgent')) {
    return { present: false, valid: true, value: undefined, raw: undefined };
  }
  const raw = env['mobileUserAgent'];
  if (isMobile) {
    if (isValidMobileUserAgentString(raw)) {
      return { present: true, valid: true, value: raw, raw };
    }
    return { present: true, valid: false, value: undefined, raw };
  }
  if (raw === null) {
    return { present: true, valid: true, value: null, raw };
  }
  return { present: true, valid: false, value: undefined, raw };
}

const CORRUPTED_SPARSE_ISSUE_SENTINEL = '<corrupted-sparse-issue>';

function safeAppendArray<T>(target: T[], value: T): void {
  Object.defineProperty(target, target.length, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function safeAppendAll(target: string[], items: readonly string[]): void {
  const len = safeArrayLength(items);
  if (len === null) {
    safeAppendArray(target, CORRUPTED_SPARSE_ISSUE_SENTINEL);
    return;
  }
  for (let i = 0; i < len; i += 1) {
    if (Object.prototype.hasOwnProperty.call(items, i)) {
      safeAppendArray(target, items[i]!);
    } else {
      safeAppendArray(target, CORRUPTED_SPARSE_ISSUE_SENTINEL);
    }
  }
}

function safeAppendAllMismatches(
  target: DeterminismMismatch[],
  items: readonly DeterminismMismatch[],
): void {
  const len = safeArrayLength(items);
  if (len === null) {
    safeAppendArray(target, {
      field: CORRUPTED_SPARSE_ISSUE_SENTINEL,
      run1: CORRUPTED_SPARSE_ISSUE_SENTINEL,
      run2: CORRUPTED_SPARSE_ISSUE_SENTINEL,
    });
    return;
  }
  for (let i = 0; i < len; i += 1) {
    if (Object.prototype.hasOwnProperty.call(items, i)) {
      safeAppendArray(target, items[i]!);
    } else {
      safeAppendArray(target, {
        field: CORRUPTED_SPARSE_ISSUE_SENTINEL,
        run1: CORRUPTED_SPARSE_ISSUE_SENTINEL,
        run2: CORRUPTED_SPARSE_ISSUE_SENTINEL,
      });
    }
  }
}

/**
 * Normalizes Chrome launch flags for cross-run comparability checks:
 * - Preserves all rendering, VSync, window, and pacing flags verbatim (via JSON array serialization to avoid whitespace ambiguity)
 * - Normalizes per-session ephemeral profile/debug-port args (`--user-data-dir`, `--remote-debugging-port`, single- or two-token forms)
 * - Returns an explicit `<missing>` sentinel when `flags` is not an array (so `undefined`/`null` never silently equals `[]`)
 * - Rejects live/revoked Proxies and non-plain arrays with 0 traps and guards sparse/oversized arrays in O(ownKeys)
 */
function normalizeComparableChromeFlags(flags: readonly string[] | null | undefined): string {
  if (!safeIsArray(flags)) {
    return '<missing>';
  }
  if (isNodeUtilExoticObjectSafe(flags) || !isPlainArraySafe(flags)) {
    return '<non-plain-array>';
  }
  const len = safeArrayLength(flags);
  if (len === null) {
    return '<missing>';
  }
  if (len > MAX_CHROME_FLAGS_LENGTH) {
    return `<oversized-chromeFlags:len=${len}>`;
  }
  const ownIndexCount = countOwnArrayIndexKeys(flags, len);
  if (ownIndexCount === null) {
    return '<non-plain-array>';
  }
  if (ownIndexCount !== len) {
    return `<sparse-chromeFlags:len=${len},own=${ownIndexCount}>`;
  }
  const normalized: string[] = [];
  for (let i = 0; i < len; i += 1) {
    try {
      if (!Object.prototype.hasOwnProperty.call(flags, i)) {
        safeAppendArray(normalized, '<sparse-hole>');
        continue;
      }
      const raw: unknown = flags[i];
      if (typeof raw !== 'string') {
        safeAppendArray(normalized, `<non-string:${raw === null ? 'null' : typeof raw}>`);
        continue;
      }
      if (raw.startsWith('--user-data-dir=')) {
        safeAppendArray(normalized, '--user-data-dir=<ephemeral>');
        continue;
      }
      if (raw === '--user-data-dir') {
        safeAppendArray(normalized, '--user-data-dir=<ephemeral>');
        if (i + 1 < len && Object.prototype.hasOwnProperty.call(flags, i + 1)) {
          const nextVal: unknown = flags[i + 1];
          if (typeof nextVal === 'string' && !nextVal.startsWith('--')) {
            i += 1;
          }
        }
        continue;
      }
      if (raw.startsWith('--remote-debugging-port=')) {
        safeAppendArray(normalized, '--remote-debugging-port=<ephemeral>');
        continue;
      }
      if (raw === '--remote-debugging-port') {
        safeAppendArray(normalized, '--remote-debugging-port=<ephemeral>');
        if (i + 1 < len && Object.prototype.hasOwnProperty.call(flags, i + 1)) {
          const nextVal: unknown = flags[i + 1];
          if (typeof nextVal === 'string' && !nextVal.startsWith('--')) {
            i += 1;
          }
        }
        continue;
      }
      safeAppendArray(normalized, raw);
    } catch {
      safeAppendArray(normalized, '<thrown>');
    }
  }
  return JSON.stringify(normalized);
}

function safeIsArray(value: unknown): value is unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

function isSafePlainArray(value: unknown): value is unknown[] {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  if (isNodeUtilExoticObjectSafe(value)) {
    return false;
  }
  return safeIsArray(value);
}

function safeArrayLength(value: unknown): number | null {
  if (!safeIsArray(value) || isNodeUtilExoticObjectSafe(value)) {
    return null;
  }
  try {
    const len = value.length;
    return typeof len === 'number' && Number.isSafeInteger(len) && len >= 0 ? len : null;
  } catch {
    return null;
  }
}

interface SafeOwnPropRead {
  readonly present: boolean;
  readonly value: unknown;
  readonly threw: boolean;
}

function readOwnPropSafe(obj: Record<string, unknown> | null, key: string): SafeOwnPropRead {
  if (obj === null) {
    return { present: false, value: undefined, threw: false };
  }
  try {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      return { present: false, value: undefined, threw: false };
    }
    return { present: true, value: obj[key], threw: false };
  } catch {
    return { present: true, value: undefined, threw: true };
  }
}

type ExoticObjectPredicate = (value: unknown) => boolean;

const REFLECT_APPLY = Reflect.apply;
const FINALIZATION_UNREGISTER_DUMMY_TOKEN: Readonly<Record<string, never>> = Object.freeze({});
const EMPTY_PROBE_ARGS: readonly unknown[] = Object.freeze([]);
const ZERO_PROBE_ARGS: readonly unknown[] = Object.freeze([0]);
const HEADER_PROBE_ARGS: readonly unknown[] = Object.freeze(['x']);
const UNREGISTER_PROBE_ARGS: readonly unknown[] = Object.freeze([
  FINALIZATION_UNREGISTER_DUMMY_TOKEN,
]);
const UNCLONEABLE_PROBE_SYM: symbol = Symbol('v8_plain_object_probe');

const MAP_ENTRIES = Map.prototype.entries as (
  this: unknown,
) => IterableIterator<[unknown, unknown]>;
const MAP_ITER_NEXT = (
  Object.getPrototypeOf(new Map().entries()) as {
    next(this: unknown): IteratorResult<[unknown, unknown]>;
  }
).next;
const SET_VALUES = Set.prototype.values as (this: unknown) => IterableIterator<unknown>;
const SET_ITER_NEXT = (
  Object.getPrototypeOf(new Set().values()) as {
    next(this: unknown): IteratorResult<unknown>;
  }
).next;

function loadNodeUtilTypesObject(): object | null {
  try {
    const loader: unknown =
      typeof process === 'object' && process !== null
        ? Reflect.get(process, 'getBuiltinModule')
        : undefined;
    if (typeof loader !== 'function') {
      return null;
    }
    const utilMod: unknown = (loader as (id: string) => unknown).call(process, 'node:util');
    if (typeof utilMod !== 'object' || utilMod === null) {
      return null;
    }
    const typesObj: unknown = Reflect.get(utilMod, 'types');
    return typeof typesObj === 'object' && typesObj !== null ? typesObj : null;
  } catch {
    return null;
  }
}

const NODE_UTIL_TYPES_OBJ: object | null = loadNodeUtilTypesObject();

function getNodeUtilTypePredicate(name: string): ExoticObjectPredicate | null {
  if (NODE_UTIL_TYPES_OBJ === null) {
    return null;
  }
  try {
    const fn: unknown = Reflect.get(NODE_UTIL_TYPES_OBJ, name);
    return typeof fn === 'function' ? (fn as ExoticObjectPredicate) : null;
  } catch {
    return null;
  }
}

const IS_PROXY_PREDICATE: ExoticObjectPredicate | null = getNodeUtilTypePredicate('isProxy');
const IS_MAP_PREDICATE: ExoticObjectPredicate | null = getNodeUtilTypePredicate('isMap');
const IS_SET_PREDICATE: ExoticObjectPredicate | null = getNodeUtilTypePredicate('isSet');
const IS_NATIVE_ERROR_PREDICATE: ExoticObjectPredicate | null =
  getNodeUtilTypePredicate('isNativeError');

function loadNodeUtilExoticPredicates(): readonly ExoticObjectPredicate[] {
  if (NODE_UTIL_TYPES_OBJ === null) {
    return [];
  }
  try {
    // Place isProxy FIRST so Proxies are caught in V8 C++ (0 traps) before any JS brand probe can run.
    const predicateNames: readonly string[] = [
      'isProxy',
      'isArgumentsObject',
      'isDate',
      'isRegExp',
      'isMap',
      'isSet',
      'isNativeError',
      'isArrayBufferView',
      'isBoxedPrimitive',
      'isPromise',
      'isWeakMap',
      'isWeakSet',
      'isArrayBuffer',
      'isSharedArrayBuffer',
      'isGeneratorObject',
      'isModuleNamespaceObject',
      'isMapIterator',
      'isSetIterator',
      'isExternal',
      'isCryptoKey',
      'isKeyObject',
    ];
    const predicates: ExoticObjectPredicate[] = [];
    for (let i = 0; i < predicateNames.length; i += 1) {
      const fn = getNodeUtilTypePredicate(predicateNames[i]!);
      if (fn !== null) {
        safeAppendArray(predicates, fn);
      }
    }
    return Object.freeze(predicates);
  } catch {
    return [];
  }
}

function readGlobalConstructor(root: object, path: readonly string[]): object | null {
  let curr: unknown = root;
  for (let i = 0; i < path.length; i += 1) {
    if ((typeof curr !== 'object' && typeof curr !== 'function') || curr === null) {
      return null;
    }
    curr = Reflect.get(curr, path[i]!);
  }
  return (typeof curr === 'object' || typeof curr === 'function') && curr !== null
    ? (curr as object)
    : null;
}

function readPrototypeObject(ctor: object | null): object | null {
  if (ctor === null) {
    return null;
  }
  const proto: unknown = Reflect.get(ctor, 'prototype');
  return typeof proto === 'object' && proto !== null ? proto : null;
}

function makeBrandProbe(
  fn: unknown,
  args: readonly unknown[] = EMPTY_PROBE_ARGS,
): ExoticObjectPredicate | null {
  if (typeof fn !== 'function') {
    return null;
  }
  const probeFn = fn as (...probeArgs: readonly unknown[]) => unknown;
  return (value: unknown): boolean => {
    try {
      REFLECT_APPLY(probeFn, value, args);
      return true;
    } catch {
      return false;
    }
  };
}

function makeGetterBrandProbe(
  root: object,
  ctorPath: readonly string[],
  propName: string,
): ExoticObjectPredicate | null {
  try {
    const proto = readPrototypeObject(readGlobalConstructor(root, ctorPath));
    if (proto === null) {
      return null;
    }
    const desc = Object.getOwnPropertyDescriptor(proto, propName);
    return makeBrandProbe(desc?.get);
  } catch {
    return null;
  }
}

function makeMethodBrandProbe(
  root: object,
  ctorPath: readonly string[],
  methodName: string,
  args: readonly unknown[] = EMPTY_PROBE_ARGS,
): ExoticObjectPredicate | null {
  try {
    const proto = readPrototypeObject(readGlobalConstructor(root, ctorPath));
    if (proto === null) {
      return null;
    }
    const desc = Object.getOwnPropertyDescriptor(proto, methodName);
    return makeBrandProbe(desc?.value, args);
  } catch {
    return null;
  }
}

function makeStaticMethodBrandProbe(
  root: object,
  ctorPath: readonly string[],
  methodName: string,
): ExoticObjectPredicate | null {
  try {
    const ctor = readGlobalConstructor(root, ctorPath);
    if (ctor === null) {
      return null;
    }
    const desc = Object.getOwnPropertyDescriptor(ctor, methodName);
    if (typeof desc?.value !== 'function') {
      return null;
    }
    const staticFn = desc.value as (target: unknown) => unknown;
    return (value: unknown): boolean => {
      try {
        REFLECT_APPLY(staticFn, ctor, [value]);
        return true;
      } catch {
        return false;
      }
    };
  } catch {
    return null;
  }
}

function makeIntlSegmentsBrandProbe(root: object): ExoticObjectPredicate | null {
  try {
    let segProto = readPrototypeObject(readGlobalConstructor(root, ['Intl', 'Segments']));
    if (segProto === null) {
      const segmenterCtor = readGlobalConstructor(root, ['Intl', 'Segmenter']);
      if (typeof segmenterCtor !== 'function') {
        return null;
      }
      const segmenter: unknown = Reflect.construct(
        segmenterCtor as new () => object,
        EMPTY_PROBE_ARGS,
      );
      if (typeof segmenter !== 'object' || segmenter === null) {
        return null;
      }
      const segmentFn: unknown = Reflect.get(segmenter, 'segment');
      if (typeof segmentFn !== 'function') {
        return null;
      }
      const sampleSegments: unknown = REFLECT_APPLY(
        segmentFn as (input: string) => unknown,
        segmenter,
        [''],
      );
      if (typeof sampleSegments !== 'object' || sampleSegments === null) {
        return null;
      }
      const proto: unknown = Object.getPrototypeOf(sampleSegments);
      segProto = typeof proto === 'object' && proto !== null ? proto : null;
    }
    if (segProto === null) {
      return null;
    }
    const desc = Object.getOwnPropertyDescriptor(segProto, 'containing');
    return makeBrandProbe(desc?.value, ZERO_PROBE_ARGS);
  } catch {
    return null;
  }
}

function makeEventTargetBrandProbe(root: object): ExoticObjectPredicate | null {
  try {
    const ctor = readGlobalConstructor(root, ['EventTarget']);
    if (typeof ctor !== 'function') {
      return null;
    }
    const sample: unknown = Reflect.construct(ctor as new () => object, []);
    if (typeof sample !== 'object' || sample === null) {
      return null;
    }
    const kEventsSym = Object.getOwnPropertySymbols(sample).find(
      (sym) => sym.description === 'kEvents',
    );
    if (kEventsSym === undefined) {
      return null;
    }
    return (value: unknown): boolean =>
      typeof value === 'object' &&
      value !== null &&
      Object.prototype.hasOwnProperty.call(value, kEventsSym);
  } catch {
    return null;
  }
}

function makeWebStreamsBrandProbe(root: object): ExoticObjectPredicate | null {
  try {
    const rsCtor = readGlobalConstructor(root, ['ReadableStream']);
    if (typeof rsCtor !== 'function') {
      return null;
    }
    const sample: unknown = Reflect.construct(rsCtor as new () => object, []);
    if (typeof sample !== 'object' || sample === null) {
      return null;
    }
    const syms = Object.getOwnPropertySymbols(sample);
    const kTypeSym = syms.find((sym) => sym.description === 'kType');
    const kStateSym = syms.find((sym) => sym.description === 'kState');
    if (kTypeSym === undefined && kStateSym === undefined) {
      return null;
    }
    return (value: unknown): boolean =>
      typeof value === 'object' &&
      value !== null &&
      ((kTypeSym !== undefined && Object.prototype.hasOwnProperty.call(value, kTypeSym)) ||
        (kStateSym !== undefined && Object.prototype.hasOwnProperty.call(value, kStateSym)));
  } catch {
    return null;
  }
}

function hasReachableUnsafeValueForV8Serializer(root: object): boolean {
  if (
    IS_PROXY_PREDICATE === null ||
    IS_MAP_PREDICATE === null ||
    IS_SET_PREDICATE === null ||
    IS_NATIVE_ERROR_PREDICATE === null
  ) {
    return true;
  }
  const visited = new Set<object>();
  const queue: object[] = [];
  safeAppendArray(queue, root);
  let cursor = 0;
  let inspectedKeys = 0;
  while (cursor < queue.length) {
    const current = queue[cursor]!;
    cursor += 1;
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    if (visited.size > 4096) {
      return true;
    }
    // Check Proxy first in V8 C++ (0 traps) before any JS introspection.
    if (IS_PROXY_PREDICATE(current)) {
      return true;
    }
    // V8 Serializer reads name/message/stack/cause/errors (including non-enumerable getters) on Errors/DOMExceptions.
    if (IS_NATIVE_ERROR_PREDICATE(current)) {
      return true;
    }
    // V8 Serializer traverses [[MapData]] keys and values.
    if (IS_MAP_PREDICATE(current)) {
      try {
        const iter = REFLECT_APPLY(MAP_ENTRIES, current, EMPTY_PROBE_ARGS);
        while (true) {
          const step = REFLECT_APPLY(MAP_ITER_NEXT, iter, EMPTY_PROBE_ARGS);
          if (step.done) {
            break;
          }
          inspectedKeys += 1;
          if (inspectedKeys > 32768) {
            return true;
          }
          const entry: unknown = step.value;
          if (safeIsArray(entry)) {
            const mapKey: unknown = entry[0];
            const mapVal: unknown = entry[1];
            if (typeof mapKey === 'object' && mapKey !== null && !visited.has(mapKey)) {
              safeAppendArray(queue, mapKey);
            }
            if (typeof mapVal === 'object' && mapVal !== null && !visited.has(mapVal)) {
              safeAppendArray(queue, mapVal);
            }
          }
        }
      } catch {
        return true;
      }
      continue;
    }
    // V8 Serializer traverses [[SetData]] entries.
    if (IS_SET_PREDICATE(current)) {
      try {
        const iter = REFLECT_APPLY(SET_VALUES, current, EMPTY_PROBE_ARGS);
        while (true) {
          const step = REFLECT_APPLY(SET_ITER_NEXT, iter, EMPTY_PROBE_ARGS);
          if (step.done) {
            break;
          }
          inspectedKeys += 1;
          if (inspectedKeys > 32768) {
            return true;
          }
          const item: unknown = step.value;
          if (typeof item === 'object' && item !== null && !visited.has(item)) {
            safeAppendArray(queue, item);
          }
        }
      } catch {
        return true;
      }
      continue;
    }
    // Other node:util exotics (Date, RegExp, ArrayBuffer/View, BoxedPrimitive, Promise, WeakMap/Set, etc.)
    // do not invoke user getters during V8 Serializer traversal.
    if (isNodeUtilExoticObjectSafe(current)) {
      continue;
    }
    let keys: string[];
    try {
      keys = Object.getOwnPropertyNames(current);
    } catch {
      return true;
    }
    for (let i = 0; i < keys.length; i += 1) {
      inspectedKeys += 1;
      if (inspectedKeys > 32768) {
        return true;
      }
      const key = keys[i]!;
      let desc: PropertyDescriptor | undefined;
      try {
        desc = Object.getOwnPropertyDescriptor(current, key);
      } catch {
        return true;
      }
      if (desc === undefined || desc.enumerable !== true) {
        continue;
      }
      if (typeof desc.get === 'function') {
        return true;
      }
      const propVal: unknown = desc.value;
      if (typeof propVal === 'object' && propVal !== null && !visited.has(propVal)) {
        safeAppendArray(queue, propVal);
      }
    }
  }
  return false;
}

function makeV8NonPlainObjectProbe(): ExoticObjectPredicate | null {
  try {
    const loader: unknown =
      typeof process === 'object' && process !== null
        ? Reflect.get(process, 'getBuiltinModule')
        : undefined;
    if (typeof loader !== 'function') {
      return null;
    }
    const v8Mod: unknown = (loader as (id: string) => unknown).call(process, 'node:v8');
    if (typeof v8Mod !== 'object' || v8Mod === null) {
      return null;
    }
    const serializerCtor: unknown = Reflect.get(v8Mod, 'Serializer');
    if (typeof serializerCtor !== 'function') {
      return null;
    }
    interface V8SerializerLike {
      writeHeader(): void;
      writeValue(val: unknown): void;
      releaseBuffer(): Uint8Array;
    }
    const Ctor = serializerCtor as new () => V8SerializerLike;
    const headerProbe = new Ctor();
    headerProbe.writeHeader();
    const headerLen = headerProbe.releaseBuffer().byteLength;
    const plainProbe = new Ctor();
    plainProbe.writeHeader();
    plainProbe.writeValue({});
    const plainBuf = plainProbe.releaseBuffer();
    if (plainBuf.byteLength <= headerLen) {
      return null;
    }
    const beginJsObjectTag = plainBuf[headerLen];
    if (beginJsObjectTag === undefined) {
      return null;
    }
    const isRejectedByV8Serializer = (target: object): boolean => {
      const ser = new Ctor();
      ser.writeHeader();
      try {
        ser.writeValue(target);
      } catch {
        // Plain objects with uncloneable property values (e.g. UNCLONEABLE_PROBE_SYM, functions, Symbols)
        // emit beginJsObjectTag at buf[headerLen] before failing on that property.
      }
      const buf = ser.releaseBuffer();
      return buf.byteLength <= headerLen || buf[headerLen] !== beginJsObjectTag;
    };
    // Self-check that a plain object truncated at its first key by UNCLONEABLE_PROBE_SYM still emits beginJsObjectTag.
    if (isRejectedByV8Serializer({ k: UNCLONEABLE_PROBE_SYM })) {
      return null;
    }
    // Self-check that V8 rejects non-JSObject internal slots (e.g. Array Iterator) before emitting beginJsObjectTag.
    const sampleIter = Object.setPrototypeOf([].values(), Object.prototype) as object;
    if (!isRejectedByV8Serializer(sampleIter)) {
      return null;
    }
    return (value: unknown): boolean => {
      if (typeof value !== 'object' || value === null) {
        return false;
      }
      let enumKeys: string[];
      try {
        enumKeys = Object.keys(value);
      } catch {
        return true;
      }
      if (enumKeys.length === 0) {
        return isRejectedByV8Serializer(value);
      }
      const k0 = enumKeys[0]!;
      let desc0: PropertyDescriptor | undefined;
      try {
        desc0 = Object.getOwnPropertyDescriptor(value, k0);
      } catch {
        return true;
      }
      if (desc0 === undefined) {
        return true;
      }
      // Fast O(1) zero-side-effect Path A: configurable first enumerable key
      // (covers normal mutable objects and Object.preventExtensions objects without invoking getters or traversing nested graphs).
      if (desc0.configurable === true) {
        let patched = false;
        try {
          Object.defineProperty(value, k0, {
            value: UNCLONEABLE_PROBE_SYM,
            writable: false,
            enumerable: true,
            configurable: true,
          });
          patched = true;
          return isRejectedByV8Serializer(value);
        } catch {
          return true;
        } finally {
          if (patched) {
            Object.defineProperty(value, k0, desc0);
          }
        }
      }
      // Fast O(1) zero-side-effect Path B: non-configurable writable data key (covers Object.seal).
      if (Object.prototype.hasOwnProperty.call(desc0, 'value') && desc0.writable === true) {
        let patched = false;
        try {
          Object.defineProperty(value, k0, { value: UNCLONEABLE_PROBE_SYM });
          patched = true;
          return isRejectedByV8Serializer(value);
        } catch {
          return true;
        } finally {
          if (patched) {
            Object.defineProperty(value, k0, { value: desc0.value });
          }
        }
      }
      // Read-only fallback (Object.freeze or non-configurable accessor/read-only k0):
      // Fail-closed (return true) if any reachable getter (including inside Map/Set), Proxy, NativeError,
      // or budget overflow is detected; never fail-open or poison VERIFIED_NON_BRANDED_OBJECTS.
      if (hasReachableUnsafeValueForV8Serializer(value)) {
        return true;
      }
      return isRejectedByV8Serializer(value);
    };
  } catch {
    return null;
  }
}

function loadNativeBrandProbes(): readonly ExoticObjectPredicate[] {
  const root: object = globalThis;
  const candidates: readonly (ExoticObjectPredicate | null)[] = [
    makeGetterBrandProbe(root, ['URL'], 'href'),
    makeGetterBrandProbe(root, ['URLSearchParams'], 'size'),
    makeGetterBrandProbe(root, ['URLPattern'], 'protocol'),
    makeMethodBrandProbe(root, ['WeakRef'], 'deref'),
    makeMethodBrandProbe(root, ['FinalizationRegistry'], 'unregister', UNREGISTER_PROBE_ARGS),
    makeGetterBrandProbe(root, ['DisposableStack'], 'disposed'),
    makeGetterBrandProbe(root, ['AsyncDisposableStack'], 'disposed'),
    makeGetterBrandProbe(root, ['TextEncoder'], 'encoding'),
    makeGetterBrandProbe(root, ['TextDecoder'], 'encoding'),
    makeGetterBrandProbe(root, ['AbortController'], 'signal'),
    makeGetterBrandProbe(root, ['AbortSignal'], 'aborted'),
    makeEventTargetBrandProbe(root),
    makeGetterBrandProbe(root, ['Event'], 'type'),
    makeMethodBrandProbe(root, ['Headers'], 'has', HEADER_PROBE_ARGS),
    makeGetterBrandProbe(root, ['Request'], 'url'),
    makeGetterBrandProbe(root, ['Response'], 'status'),
    makeMethodBrandProbe(root, ['FormData'], 'has', HEADER_PROBE_ARGS),
    makeGetterBrandProbe(root, ['Blob'], 'size'),
    makeGetterBrandProbe(root, ['MessagePort'], 'onmessage'),
    makeGetterBrandProbe(root, ['BroadcastChannel'], 'name'),
    makeWebStreamsBrandProbe(root),
    makeGetterBrandProbe(root, ['ReadableStream'], 'locked'),
    makeGetterBrandProbe(root, ['WritableStream'], 'locked'),
    makeGetterBrandProbe(root, ['WritableStreamDefaultWriter'], 'desiredSize'),
    makeGetterBrandProbe(root, ['TransformStream'], 'readable'),
    makeGetterBrandProbe(root, ['DOMException'], 'code'),
    makeGetterBrandProbe(root, ['TextEncoderStream'], 'encoding'),
    makeGetterBrandProbe(root, ['TextDecoderStream'], 'encoding'),
    makeGetterBrandProbe(root, ['CompressionStream'], 'readable'),
    makeGetterBrandProbe(root, ['DecompressionStream'], 'readable'),
    makeGetterBrandProbe(root, ['Crypto'], 'subtle'),
    makeGetterBrandProbe(root, ['WebSocket'], 'readyState'),
    makeGetterBrandProbe(root, ['Performance'], 'timeOrigin'),
    makeGetterBrandProbe(root, ['ByteLengthQueuingStrategy'], 'highWaterMark'),
    makeGetterBrandProbe(root, ['CountQueuingStrategy'], 'highWaterMark'),
    makeStaticMethodBrandProbe(root, ['WebAssembly', 'Module'], 'exports'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Memory'], 'buffer'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Table'], 'length'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Global'], 'value'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Instance'], 'exports'),
    makeGetterBrandProbe(root, ['Temporal', 'Instant'], 'epochMilliseconds'),
    makeGetterBrandProbe(root, ['Temporal', 'Duration'], 'years'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainDate'], 'year'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainTime'], 'hour'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainDateTime'], 'year'),
    makeGetterBrandProbe(root, ['Temporal', 'ZonedDateTime'], 'epochMilliseconds'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainYearMonth'], 'year'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainMonthDay'], 'day'),
    makeMethodBrandProbe(root, ['Intl', 'DateTimeFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'NumberFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'Collator'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'PluralRules'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'RelativeTimeFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'ListFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'Segmenter'], 'resolvedOptions'),
    makeIntlSegmentsBrandProbe(root),
    makeMethodBrandProbe(root, ['Intl', 'DisplayNames'], 'resolvedOptions'),
    makeGetterBrandProbe(root, ['Intl', 'Locale'], 'baseName'),
    makeMethodBrandProbe(root, ['Intl', 'DurationFormat'], 'resolvedOptions'),
    // Catches V8 non-JSObject internal-slot objects (Array/String/RegExpString/Segment/IteratorHelper/Iterator.from)
    // in O(1) without calling .next(), mutating iterator state, or invoking getters.
    makeV8NonPlainObjectProbe(),
  ];
  const probes: ExoticObjectPredicate[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const probe = candidates[i];
    if (probe !== null && probe !== undefined) {
      safeAppendArray(probes, probe);
    }
  }
  return Object.freeze(probes);
}

const EXOTIC_OBJECT_PREDICATES: readonly ExoticObjectPredicate[] = loadNodeUtilExoticPredicates();
const NATIVE_BRAND_PROBES: readonly ExoticObjectPredicate[] = loadNativeBrandProbes();

function isNodeUtilExoticObject(value: object): boolean {
  for (let i = 0; i < EXOTIC_OBJECT_PREDICATES.length; i += 1) {
    if (EXOTIC_OBJECT_PREDICATES[i]!(value)) {
      return true;
    }
  }
  return false;
}

function isNodeUtilExoticObjectSafe(value: object): boolean {
  try {
    return isNodeUtilExoticObject(value);
  } catch {
    return true;
  }
}

const VERIFIED_NON_BRANDED_OBJECTS = new WeakSet<object>();

function matchesNativeBrandProbe(value: object): boolean {
  for (let i = 0; i < NATIVE_BRAND_PROBES.length; i += 1) {
    if (NATIVE_BRAND_PROBES[i]!(value)) {
      return true;
    }
  }
  return false;
}

function hasNativeBrandPlainProto(value: object): boolean {
  const hasNoOwnSymbols = Object.getOwnPropertySymbols(value).length === 0;
  if (hasNoOwnSymbols && VERIFIED_NON_BRANDED_OBJECTS.has(value)) {
    return false;
  }
  if (matchesNativeBrandProbe(value)) {
    return true;
  }
  if (hasNoOwnSymbols) {
    VERIFIED_NON_BRANDED_OBJECTS.add(value);
  }
  return false;
}

function isPlainArraySafe(value: unknown[]): boolean {
  try {
    return (
      Object.getPrototypeOf(value) === Array.prototype &&
      !Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
    );
  } catch {
    return false;
  }
}

function isCanonicalArrayIndexKey(key: string, arrayLen: number): boolean {
  if (key.length === 0) {
    return false;
  }
  const firstCode = key.charCodeAt(0);
  if (firstCode < 48 || firstCode > 57) {
    return false;
  }
  const idx = Number(key);
  return Number.isInteger(idx) && idx >= 0 && idx < arrayLen && String(idx) === key;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || value === undefined || typeof value !== 'object') {
    return false;
  }
  if (isNodeUtilExoticObjectSafe(value)) {
    return false;
  }
  return !safeIsArray(value);
}

function isPlainSubRecord(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value)) {
    return false;
  }
  try {
    // Phase 1 (pure V8 C++ internal slots & own-property checks; 0 Proxy traps, 0 allocations):
    // Verify value and its entire prototype chain are free of Proxies / V8 exotic objects,
    // custom constructor / Symbol.toStringTag properties, and depth > 16 BEFORE running any
    // JS native brand probe that could walk a prototype chain onto a Proxy and leak internal Symbols.
    if (
      isNodeUtilExoticObject(value) ||
      Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
    ) {
      return false;
    }
    let proto: unknown = Object.getPrototypeOf(value);
    let depth = 0;
    let hasCustomProto = false;
    while (proto !== null && proto !== Object.prototype) {
      depth += 1;
      if (
        depth > 16 ||
        typeof proto !== 'object' ||
        isNodeUtilExoticObject(proto) ||
        Object.prototype.hasOwnProperty.call(proto, 'constructor') ||
        Object.prototype.hasOwnProperty.call(proto, Symbol.toStringTag)
      ) {
        return false;
      }
      hasCustomProto = true;
      proto = Object.getPrototypeOf(proto);
    }
    // Phase 2 (JS native brand probes): safe once value and its entire prototype chain
    // are proven free of Proxies and V8 exotic objects.
    if (!hasCustomProto) {
      if (hasNativeBrandPlainProto(value)) {
        return false;
      }
    } else {
      if (matchesNativeBrandProbe(value)) {
        return false;
      }
      let chainProto: unknown = Object.getPrototypeOf(value);
      let chainDepth = 0;
      while (chainProto !== null && chainProto !== Object.prototype && chainDepth < 16) {
        chainDepth += 1;
        if (typeof chainProto !== 'object' || matchesNativeBrandProbe(chainProto)) {
          return false;
        }
        chainProto = Object.getPrototypeOf(chainProto);
      }
    }
  } catch {
    return false;
  }
  return true;
}

function isStrictPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value)) {
    return false;
  }
  try {
    if (
      isNodeUtilExoticObject(value) ||
      Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
    ) {
      return false;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return false;
    }
    return !hasNativeBrandPlainProto(value);
  } catch {
    return false;
  }
}

const FLAG_DISABLE_GPU_VSYNC = '--disable-gpu-vsync';
const FLAG_DISABLE_FRAME_RATE_LIMIT = '--disable-frame-rate-limit';
const FLAG_RUN_ALL_COMPOSITOR_STAGES = '--run-all-compositor-stages-before-draw';
const FULL_CHROME_LAUNCH_MARKER_FLAGS: ReadonlySet<string> = new Set([
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
]);
const WINDOW_SIZE_VALUE_REGEX = /^([1-9]\d*),([1-9]\d*)$/;
const POSITIVE_INT_QUERY_REGEX = /^[1-9]\d*$/;
const UINT_QUERY_REGEX = /^(?:0|[1-9]\d*)$/;

function getGitDirtyCouplingError(
  gitDirty: unknown,
  gameDirty: unknown,
  qaHarnessDirty: unknown,
): string | null {
  if (gameDirty === true || qaHarnessDirty === true) {
    if (gitDirty !== true) {
      return `environment.gitDirty=${formatSafeValue(gitDirty)} mismatches Boolean(gameDirty=${formatSafeValue(gameDirty)} || qaHarnessDirty=${formatSafeValue(qaHarnessDirty)}) (must be true when any tracked tree is dirty)`;
    }
    return null;
  }
  if (gitDirty === true && gameDirty === false && qaHarnessDirty === false) {
    return 'environment.gitDirty=true mismatches Boolean(gameDirty=false || qaHarnessDirty=false)';
  }
  return null;
}

function validatePaceChromeFlagsCoupling(pace: unknown, chromeFlags: unknown): string | null {
  if (!isValidChromeFramePace(pace) || !hasValidChromeFlags(chromeFlags)) {
    return null;
  }
  let hasDisableGpuVsync = false;
  let hasDisableFrameRateLimit = false;
  let hasRunAllCompositorStages = false;
  let isFullLaunchArgList = false;
  for (let i = 0; i < chromeFlags.length; i += 1) {
    const flag = chromeFlags[i]!;
    if (flag === FLAG_DISABLE_GPU_VSYNC) {
      hasDisableGpuVsync = true;
    } else if (flag === FLAG_DISABLE_FRAME_RATE_LIMIT) {
      hasDisableFrameRateLimit = true;
    } else if (flag === FLAG_RUN_ALL_COMPOSITOR_STAGES) {
      hasRunAllCompositorStages = true;
    }
    if (FULL_CHROME_LAUNCH_MARKER_FLAGS.has(flag)) {
      isFullLaunchArgList = true;
    }
  }
  if (pace === 'vsync') {
    const forbidden: string[] = [];
    if (hasDisableGpuVsync) safeAppendArray(forbidden, FLAG_DISABLE_GPU_VSYNC);
    if (hasDisableFrameRateLimit) safeAppendArray(forbidden, FLAG_DISABLE_FRAME_RATE_LIMIT);
    if (hasRunAllCompositorStages) safeAppendArray(forbidden, FLAG_RUN_ALL_COMPOSITOR_STAGES);
    if (forbidden.length > 0) {
      return `environment.pace=vsync conflicts with environment.chromeFlags pacing flag(s): ${forbidden.join(', ')}`;
    }
    return null;
  }
  if (pace === 'uncapped') {
    const forbidden: string[] = [];
    if (hasDisableGpuVsync) safeAppendArray(forbidden, FLAG_DISABLE_GPU_VSYNC);
    if (hasRunAllCompositorStages) safeAppendArray(forbidden, FLAG_RUN_ALL_COMPOSITOR_STAGES);
    if (forbidden.length > 0) {
      return `environment.pace=uncapped conflicts with fast-only environment.chromeFlags flag(s): ${forbidden.join(', ')}`;
    }
    if (isFullLaunchArgList && !hasDisableFrameRateLimit) {
      return `environment.pace=uncapped requires ${FLAG_DISABLE_FRAME_RATE_LIMIT} in environment.chromeFlags`;
    }
    return null;
  }
  // pace === 'fast'
  if (isFullLaunchArgList || hasRunAllCompositorStages) {
    const missing: string[] = [];
    if (!hasDisableGpuVsync) safeAppendArray(missing, FLAG_DISABLE_GPU_VSYNC);
    if (!hasDisableFrameRateLimit) safeAppendArray(missing, FLAG_DISABLE_FRAME_RATE_LIMIT);
    if (!hasRunAllCompositorStages) safeAppendArray(missing, FLAG_RUN_ALL_COMPOSITOR_STAGES);
    if (missing.length > 0) {
      return `environment.pace=fast is missing required environment.chromeFlags flag(s): ${missing.join(', ')}`;
    }
  }
  return null;
}

function validateViewportWindowSizeCoupling(viewport: unknown, chromeFlags: unknown): string | null {
  if (!hasValidChromeFlags(chromeFlags)) {
    return null;
  }
  let parsedWidth: number | null = null;
  let parsedHeight: number | null = null;
  for (let i = 0; i < chromeFlags.length; i += 1) {
    const flag = chromeFlags[i]!;
    let rawVal: string | null = null;
    if (flag.startsWith('--window-size=')) {
      rawVal = flag.slice('--window-size='.length);
    } else if (flag === '--window-size') {
      if (i + 1 >= chromeFlags.length || chromeFlags[i + 1]!.startsWith('--')) {
        return 'environment.chromeFlags has dangling --window-size without W,H value';
      }
      rawVal = chromeFlags[i + 1]!;
      i += 1;
    } else {
      continue;
    }
    const match = WINDOW_SIZE_VALUE_REGEX.exec(rawVal);
    if (match === null) {
      return `environment.chromeFlags has invalid --window-size=${formatSafeValue(rawVal)} (expected positive W,H integers)`;
    }
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (!Number.isSafeInteger(w) || w <= 0 || !Number.isSafeInteger(h) || h <= 0) {
      return `environment.chromeFlags has invalid --window-size=${formatSafeValue(rawVal)} (expected safe positive W,H integers)`;
    }
    if (parsedWidth !== null && parsedHeight !== null && (w !== parsedWidth || h !== parsedHeight)) {
      return `environment.chromeFlags has conflicting --window-size values (${parsedWidth},${parsedHeight} vs ${w},${h})`;
    }
    parsedWidth = w;
    parsedHeight = h;
  }
  if (parsedWidth === null || parsedHeight === null || !hasValidViewportBacking(viewport)) {
    return null;
  }
  const vpWidth = readOwnField(viewport, 'width');
  const vpHeight = readOwnField(viewport, 'height');
  if (parsedWidth !== vpWidth || parsedHeight !== vpHeight) {
    return `environment.chromeFlags --window-size=${parsedWidth},${parsedHeight} mismatches environment.viewport=${formatSafeValue(vpWidth)}x${formatSafeValue(vpHeight)}`;
  }
  return null;
}

function decodeUrlFormComponent(raw: string): string {
  const spaced = raw.indexOf('+') >= 0 ? raw.replace(/\+/g, ' ') : raw;
  if (spaced.indexOf('%') < 0) {
    return spaced;
  }
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

function collectUrlSearchParamsSafe(search: string): ReadonlyMap<string, readonly string[]> {
  const map = new Map<string, string[]>();
  const start = search.startsWith('?') ? 1 : 0;
  let pos = start;
  const len = search.length;
  while (pos < len) {
    let amp = search.indexOf('&', pos);
    if (amp < 0) {
      amp = len;
    }
    if (amp > pos) {
      const seg = search.slice(pos, amp);
      const eq = seg.indexOf('=');
      const rawKey = eq >= 0 ? seg.slice(0, eq) : seg;
      const rawVal = eq >= 0 ? seg.slice(eq + 1) : '';
      const key = decodeUrlFormComponent(rawKey);
      const val = decodeUrlFormComponent(rawVal);
      let list = map.get(key);
      if (list === undefined) {
        list = [];
        map.set(key, list);
      }
      safeAppendArray(list, val);
    }
    pos = amp + 1;
  }
  return map;
}

function validateUrlRunCoupling(
  url: unknown,
  mode: unknown,
  noHitstop: unknown,
  requestedSeed: unknown,
  seed: unknown,
  stressTargetCount: unknown,
  envStartTide: unknown,
  requestedStartTide: unknown,
  startTide: unknown,
): readonly string[] {
  if (typeof url !== 'string' || url.trim().length === 0 || url !== url.trim()) {
    return [];
  }
  const lower = url.toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    return [
      `url=${formatSafeValue(url)} is not a valid http(s) URL (must start with http:// or https://)`,
    ];
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [`url=${formatSafeValue(url)} is not a valid http(s) URL`];
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname.length === 0) {
    return [`url=${formatSafeValue(url)} is not a valid http(s) URL`];
  }
  const issues: string[] = [];
  const addUrlIssue = (msg: string): void => {
    safeAppendArray(issues, msg);
  };
  const paramMap = collectUrlSearchParamsSafe(parsed.search);

  const stressVals = paramMap.get('stress') ?? [];
  if (stressVals.length > 0) {
    if (mode === 'normal') {
      addUrlIssue(`url ?stress=${formatSafeValue(stressVals[0])} is disallowed for mode=normal`);
    } else {
      let firstStress: number | null = null;
      let stressBad = false;
      for (let i = 0; i < stressVals.length; i += 1) {
        const raw = stressVals[i]!;
        if (!POSITIVE_INT_QUERY_REGEX.test(raw)) {
          addUrlIssue(
            `url ?stress=${formatSafeValue(raw)} is invalid (must be positive integer)`,
          );
          stressBad = true;
          break;
        }
        const n = Number(raw);
        if (!Number.isSafeInteger(n) || n <= 0) {
          addUrlIssue(
            `url ?stress=${formatSafeValue(raw)} is invalid (must be safe positive integer)`,
          );
          stressBad = true;
          break;
        }
        if (firstStress !== null && n !== firstStress) {
          addUrlIssue(
            `url has conflicting ?stress values (${firstStress} vs ${n})`,
          );
          stressBad = true;
          break;
        }
        firstStress = n;
      }
      if (
        !stressBad &&
        firstStress !== null &&
        typeof stressTargetCount === 'number' &&
        Number.isSafeInteger(stressTargetCount) &&
        stressTargetCount > 0 &&
        firstStress !== stressTargetCount
      ) {
        addUrlIssue(
          `url ?stress=${firstStress} mismatches gameplay.stressTargetCount=${stressTargetCount}`,
        );
      }
    }
  }

  const noHitstopVals = paramMap.get('nohitstop') ?? [];
  if (noHitstopVals.length > 0) {
    if (mode === 'normal') {
      addUrlIssue(
        `url ?nohitstop=${formatSafeValue(noHitstopVals[0])} is disallowed for mode=normal`,
      );
    } else {
      let invalidNoHitstop = false;
      for (let i = 0; i < noHitstopVals.length; i += 1) {
        if (noHitstopVals[i] !== '1') {
          addUrlIssue(
            `url ?nohitstop=${formatSafeValue(noHitstopVals[i])} is invalid (must be "1")`,
          );
          invalidNoHitstop = true;
          break;
        }
      }
      if (!invalidNoHitstop && noHitstop === false) {
        addUrlIssue('url ?nohitstop=1 mismatches noHitstop=false');
      }
    }
  } else if (stressVals.length > 0 && mode === 'stress' && noHitstop === true) {
    addUrlIssue('url with ?stress= is missing ?nohitstop=1 when noHitstop=true');
  }

  const seedVals = paramMap.get('seed') ?? [];
  if (seedVals.length > 0) {
    let firstSeed: number | null = null;
    let seedBad = false;
    for (let i = 0; i < seedVals.length; i += 1) {
      const raw = seedVals[i]!;
      if (!UINT_QUERY_REGEX.test(raw)) {
        addUrlIssue(`url ?seed=${formatSafeValue(raw)} is invalid (must be uint32 integer)`);
        seedBad = true;
        break;
      }
      const n = Number(raw);
      if (!isUint32Seed(n)) {
        addUrlIssue(`url ?seed=${formatSafeValue(raw)} is out of uint32 range [0, 4294967295]`);
        seedBad = true;
        break;
      }
      if (firstSeed !== null && n !== firstSeed) {
        addUrlIssue(`url has conflicting ?seed values (${firstSeed} vs ${n})`);
        seedBad = true;
        break;
      }
      firstSeed = n;
    }
    if (!seedBad && firstSeed !== null) {
      if (isUint32Seed(requestedSeed)) {
        if (firstSeed !== requestedSeed) {
          addUrlIssue(`url ?seed=${firstSeed} mismatches gameplay.requestedSeed=${requestedSeed}`);
        }
      } else if (isUint32Seed(seed) && firstSeed !== seed) {
        addUrlIssue(`url ?seed=${firstSeed} mismatches gameplay.seed=${seed}`);
      }
    }
  }

  const tideVals = paramMap.get('tide') ?? [];
  if (tideVals.length > 0) {
    if (mode === 'stress') {
      addUrlIssue(`url ?tide=${formatSafeValue(tideVals[0])} is disallowed for mode=stress`);
    } else {
      let firstTide: number | null = null;
      let tideBad = false;
      for (let i = 0; i < tideVals.length; i += 1) {
        const raw = tideVals[i]!;
        if (!POSITIVE_INT_QUERY_REGEX.test(raw)) {
          addUrlIssue(`url ?tide=${formatSafeValue(raw)} is invalid (must be integer in [2, 20])`);
          tideBad = true;
          break;
        }
        const n = Number(raw);
        if (!Number.isSafeInteger(n) || n < 2 || n > 20) {
          addUrlIssue(`url ?tide=${formatSafeValue(raw)} is out of range [2, 20]`);
          tideBad = true;
          break;
        }
        if (firstTide !== null && n !== firstTide) {
          addUrlIssue(`url has conflicting ?tide values (${firstTide} vs ${n})`);
          tideBad = true;
          break;
        }
        firstTide = n;
      }
      if (!tideBad && firstTide !== null) {
        if (envStartTide === null || requestedStartTide === null || startTide === null) {
          addUrlIssue(
            `url ?tide=${firstTide} mismatches null startTide (environment.startTide=${formatSafeValue(envStartTide)}, gameplay.requestedStartTide=${formatSafeValue(requestedStartTide)}, gameplay.startTide=${formatSafeValue(startTide)})`,
          );
        } else if (
          typeof requestedStartTide === 'number' &&
          Number.isInteger(requestedStartTide) &&
          firstTide !== requestedStartTide
        ) {
          addUrlIssue(
            `url ?tide=${firstTide} mismatches gameplay.requestedStartTide=${requestedStartTide}`,
          );
        } else if (
          typeof startTide === 'number' &&
          Number.isInteger(startTide) &&
          firstTide !== startTide
        ) {
          addUrlIssue(`url ?tide=${firstTide} mismatches gameplay.startTide=${startTide}`);
        } else if (
          typeof envStartTide === 'number' &&
          Number.isInteger(envStartTide) &&
          firstTide !== envStartTide
        ) {
          addUrlIssue(`url ?tide=${firstTide} mismatches environment.startTide=${envStartTide}`);
        }
      }
    }
  }

  return issues;
}

function isValidSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isValidExactTrimmedNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim();
}

function validateStrictCountMap(
  raw: unknown,
  fieldPath: string,
  label: string,
  issues: string[],
): void {
  if (!isStrictPlainObject(raw)) {
    safeAppendArray(issues, `${label}: ${fieldPath} must be a plain object (got ${formatSafeValue(raw)})`);
    return;
  }
  const keys = Object.keys(raw);
  const maxErrs = 8;
  let badCount = 0;
  for (let i = 0; i < keys.length && badCount < maxErrs; i += 1) {
    const key = keys[i]!;
    if (!isValidExactTrimmedNonEmptyString(key)) {
      safeAppendArray(issues, `${label}: ${fieldPath} has invalid key ${formatSafeValue(key)} (must be non-empty trimmed string)`);
      badCount += 1;
      continue;
    }
    const val: unknown = raw[key];
    if (!isValidSafeNonNegativeInt(val)) {
      safeAppendArray(issues, `${label}: ${fieldPath}[${key}]=${formatSafeValue(val)} (must be finite non-negative safe integer)`);
      badCount += 1;
    }
  }
}

function describeInvalidReportSections(
  report: unknown,
  label: string,
  requiredSections: readonly ('gameplay' | 'performance' | 'environment')[] = [
    'gameplay',
    'performance',
    'environment',
  ],
): string | null {
  if (!isPlainObject(report)) {
    const kind = report === null ? 'null' : safeIsArray(report) ? 'array' : typeof report;
    return `${label}: invalid report object (got ${kind})`;
  }
  const missing: string[] = [];
  for (let i = 0; i < requiredSections.length; i += 1) {
    const sec = requiredSections[i]!;
    if (!isPlainObject(readOwnField(report, sec))) {
      safeAppendArray(missing, sec);
    }
  }
  if (missing.length > 0) {
    return `${label}: invalid report object (missing/malformed ${missing.join(', ')})`;
  }
  return null;
}

function normalizeComparableStringList(list: readonly string[] | null | undefined): string {
  if (!safeIsArray(list)) {
    const kind = list === null ? 'null' : typeof list;
    return JSON.stringify(['non-array', kind]);
  }
  if (isNodeUtilExoticObjectSafe(list)) {
    return JSON.stringify(['non-plain-array']);
  }
  const tagged: Array<readonly [string, string?]> = [];
  for (let i = 0; i < list.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(list, i)) {
      safeAppendArray(tagged, ['hole']);
      continue;
    }
    const raw: unknown = list[i];
    if (typeof raw !== 'string') {
      const kind = raw === null ? 'null' : safeIsArray(raw) ? 'array' : typeof raw;
      safeAppendArray(tagged, ['other', kind]);
      continue;
    }
    safeAppendArray(tagged, ['str', raw]);
  }
  return JSON.stringify(['array', tagged]);
}

function isValidNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

function hasValidThrottleTierFrames(
  frames: unknown,
): frames is readonly [number, number, number, number] {
  if (!isSafePlainArray(frames) || frames.length !== 4) {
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
  if (safeIsArray(value)) {
    if (isNodeUtilExoticObjectSafe(value)) {
      return '[array]';
    }
    try {
      const maxPreview = Math.min(value.length, 8);
      const parts: string[] = [];
      for (let i = 0; i < maxPreview; i += 1) {
        if (!Object.prototype.hasOwnProperty.call(value, i)) {
          safeAppendArray(parts, '<hole>');
        } else {
          const entry: unknown = value[i];
          safeAppendArray(
            parts,
            entry === null
              ? 'null'
              : entry === undefined
                ? 'undefined'
                : typeof entry === 'symbol'
                  ? entry.toString()
                  : typeof entry === 'function'
                    ? '[function]'
                    : typeof entry === 'object'
                      ? '[object]'
                      : String(entry),
          );
        }
      }
      if (value.length > maxPreview) {
        safeAppendArray(parts, `...(${value.length})`);
      }
      return `[${parts.join(',')}]`;
    } catch {
      return '[array]';
    }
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
    if (typeof entry !== 'string' || entry.trim().length === 0 || entry !== entry.trim()) {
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
  if (!isSafePlainArray(value)) {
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
          ? entry.trim().length === 0
            ? 'empty/whitespace string'
            : 'untrimmed string'
          : typeof entry;
    return `expected array of non-empty strings (invalid entry at index ${badIdx}: ${entryKind})`;
  }
  return null;
}

interface UpgradePickValidationBounds {
  readonly maxFrame: number | null;
  readonly maxTick: number | null;
  readonly minTide: number;
  readonly maxTide: number | null;
}

function validateUpgradePickList(
  rawPicks: unknown,
  label: string,
  bounds: UpgradePickValidationBounds,
  issues: string[],
): {
  readonly isArray: boolean;
  readonly allCardIdsValid: boolean;
  readonly length: number;
  readonly cardIds: readonly string[];
} {
  if (!isSafePlainArray(rawPicks)) {
    safeAppendArray(issues, `${label}: gameplay.upgradesPicked must be an array (got ${formatSafeValue(rawPicks)})`);
    return { isArray: false, allCardIdsValid: false, length: 0, cardIds: [] };
  }
  const maxPickErrorEntries = 8;
  let badPickEntryCount = 0;
  let allCardIdsValid = true;
  const cardIds: string[] = [];
  let prevFrame: number | null = null;
  let prevTick: number | null = null;
  let prevTide: number | null = null;

  for (let i = 0; i < rawPicks.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(rawPicks, i)) {
      if (badPickEntryCount < maxPickErrorEntries) {
        safeAppendArray(issues, `${label}: gameplay.upgradesPicked[${i}] is a sparse hole`);
        badPickEntryCount += 1;
      }
      allCardIdsValid = false;
      continue;
    }
    const entry: unknown = rawPicks[i];
    if (!isPlainObject(entry)) {
      if (badPickEntryCount < maxPickErrorEntries) {
        safeAppendArray(issues, `${label}: gameplay.upgradesPicked[${i}] must be a plain object (got ${formatSafeValue(entry)})`);
        badPickEntryCount += 1;
      }
      allCardIdsValid = false;
      continue;
    }
    const pushEntryIssue = (msg: string): void => {
      if (badPickEntryCount < maxPickErrorEntries) {
        safeAppendArray(issues, msg);
      }
    };
    let entryBad = false;

    const frame = readOwnField(entry, 'frame');
    if (typeof frame !== 'number' || !Number.isSafeInteger(frame) || frame < 0) {
      pushEntryIssue(
        `${label}: gameplay.upgradesPicked[${i}].frame=${formatSafeValue(frame)} (must be finite non-negative safe integer)`,
      );
      entryBad = true;
    } else {
      if (bounds.maxFrame !== null && frame > bounds.maxFrame) {
        pushEntryIssue(
          `${label}: gameplay.upgradesPicked[${i}].frame=${frame} exceeds gameplay.renderedFrames=${bounds.maxFrame}`,
        );
        entryBad = true;
      }
      if (prevFrame !== null && frame < prevFrame) {
        pushEntryIssue(
          `${label}: gameplay.upgradesPicked[${i}].frame=${frame} is below previous pick frame=${prevFrame} (must be monotonic non-decreasing)`,
        );
        entryBad = true;
      } else {
        prevFrame = frame;
      }
    }

    const tick = readOwnField(entry, 'tick');
    if (typeof tick !== 'number' || !Number.isSafeInteger(tick) || tick < 0) {
      pushEntryIssue(
        `${label}: gameplay.upgradesPicked[${i}].tick=${formatSafeValue(tick)} (must be finite non-negative safe integer)`,
      );
      entryBad = true;
    } else {
      if (bounds.maxTick !== null && tick > bounds.maxTick) {
        pushEntryIssue(
          `${label}: gameplay.upgradesPicked[${i}].tick=${tick} exceeds gameplay.finalTick=${bounds.maxTick}`,
        );
        entryBad = true;
      }
      if (prevTick !== null && tick < prevTick) {
        pushEntryIssue(
          `${label}: gameplay.upgradesPicked[${i}].tick=${tick} is below previous pick tick=${prevTick} (must be monotonic non-decreasing)`,
        );
        entryBad = true;
      } else {
        prevTick = tick;
      }
    }

    const tide = readOwnField(entry, 'tide');
    if (
      typeof tide !== 'number' ||
      !Number.isSafeInteger(tide) ||
      tide < 1 ||
      tide > MAX_ENDLESS_TIDE_CAP
    ) {
      pushEntryIssue(
        `${label}: gameplay.upgradesPicked[${i}].tide=${formatSafeValue(tide)} (must be positive safe integer in [1, ${MAX_ENDLESS_TIDE_CAP}])`,
      );
      entryBad = true;
    } else {
      if (tide < bounds.minTide) {
        pushEntryIssue(
          `${label}: gameplay.upgradesPicked[${i}].tide=${tide} is below effective startTide=${bounds.minTide}`,
        );
        entryBad = true;
      } else if (bounds.maxTide !== null && tide > bounds.maxTide) {
        pushEntryIssue(
          `${label}: gameplay.upgradesPicked[${i}].tide=${tide} exceeds gameplay.finalTide=${bounds.maxTide}`,
        );
        entryBad = true;
      }
      if (prevTide !== null && tide < prevTide) {
        pushEntryIssue(
          `${label}: gameplay.upgradesPicked[${i}].tide=${tide} is below previous pick tide=${prevTide} (must be monotonic non-decreasing)`,
        );
        entryBad = true;
      } else {
        prevTide = tide;
      }
    }

    const slotIndex = readOwnField(entry, 'slotIndex');
    if (
      typeof slotIndex !== 'number' ||
      !Number.isSafeInteger(slotIndex) ||
      slotIndex < 0 ||
      slotIndex > 3
    ) {
      pushEntryIssue(
        `${label}: gameplay.upgradesPicked[${i}].slotIndex=${formatSafeValue(slotIndex)} (must be integer in [0, 3])`,
      );
      entryBad = true;
    }

    const draftKind = readOwnField(entry, 'draftKind');
    if (draftKind !== 'rule_card' && draftKind !== 'field_tuning') {
      pushEntryIssue(
        `${label}: gameplay.upgradesPicked[${i}].draftKind=${formatSafeValue(draftKind)} (must be rule_card or field_tuning)`,
      );
      entryBad = true;
    }

    const cardId = readOwnExactNonBlankString(entry, 'cardId');
    if (cardId === null) {
      pushEntryIssue(
        `${label}: gameplay.upgradesPicked[${i}].cardId=${formatSafeValue(readOwnField(entry, 'cardId'))} (must be non-empty trimmed string)`,
      );
      entryBad = true;
      allCardIdsValid = false;
    } else {
      safeAppendArray(cardIds, cardId);
    }

    const cardName = readOwnExactNonBlankString(entry, 'cardName');
    if (cardName === null) {
      pushEntryIssue(
        `${label}: gameplay.upgradesPicked[${i}].cardName=${formatSafeValue(readOwnField(entry, 'cardName'))} (must be non-empty trimmed string)`,
      );
      entryBad = true;
    }

    if (entryBad) {
      badPickEntryCount += 1;
    }
  }

  return {
    isArray: true,
    allCardIdsValid,
    length: rawPicks.length,
    cardIds,
  };
}

export function isUint32Seed(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 0xffffffff
  );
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
  if (!isPlainSubRecord(stats)) {
    safeAppendArray(issues, `${label} is missing`);
    return issues;
  }

  const readOwnStat = (key: string): unknown =>
    Object.prototype.hasOwnProperty.call(stats, key)
      ? (stats as Readonly<Record<string, unknown>>)[key]
      : undefined;
  const rawCount = readOwnStat('count');
  const rawMin = readOwnStat('min');
  const rawAvg = readOwnStat('avg');
  const rawP50 = readOwnStat('p50');
  const rawP95 = readOwnStat('p95');
  const rawP99 = readOwnStat('p99');
  const rawMax = readOwnStat('max');

  const requirePositiveCount = readOwnField(options, 'requirePositiveCount') === true;
  const expectedCountOpt = readOwnField(options, 'expectedCount');
  const validCount = isValidNonNegativeInt(rawCount);
  if (!validCount) {
    safeAppendArray(
      issues,
      `${label}.count=${formatSafeValue(rawCount)} (must be finite non-negative integer)`,
    );
  } else if (requirePositiveCount && rawCount <= 0) {
    safeAppendArray(issues, `${label}.count=${rawCount} (must be > 0)`);
  } else if (expectedCountOpt !== undefined && rawCount !== expectedCountOpt) {
    safeAppendArray(issues, `${label}.count=${rawCount} (expected ${formatSafeValue(expectedCountOpt)})`);
  }

  const rawStatValues = [rawMin, rawAvg, rawP50, rawP95, rawP99, rawMax];
  const allFinite = rawStatValues.every(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  if (!allFinite) {
    safeAppendArray(issues, `${label} stats must all be finite (min=${formatSafeValue(rawMin)}, avg=${formatSafeValue(rawAvg)}, p50=${formatSafeValue(rawP50)}, p95=${formatSafeValue(rawP95)}, p99=${formatSafeValue(rawP99)}, max=${formatSafeValue(rawMax)})`);
    return issues;
  }

  const statMin = rawMin as number;
  const statAvg = rawAvg as number;
  const statP50 = rawP50 as number;
  const statP95 = rawP95 as number;
  const statP99 = rawP99 as number;
  const statMax = rawMax as number;
  const statValues = [statMin, statAvg, statP50, statP95, statP99, statMax];

  const count = validCount ? rawCount : -1;
  if (count > 0) {
    if (statValues.some((v) => v <= 0)) {
      safeAppendArray(issues, `${label} stats must all be > 0 when count=${count} (min=${statMin}, avg=${statAvg}, p50=${statP50}, p95=${statP95}, p99=${statP99}, max=${statMax})`);
    } else if (
      !(
        statMin <= statP50 &&
        statP50 <= statP95 &&
        statP95 <= statP99 &&
        statP99 <= statMax &&
        statMin <= statAvg &&
        statAvg <= statMax
      )
    ) {
      safeAppendArray(issues, `${label} must satisfy min <= p50 <= p95 <= p99 <= max and min <= avg <= max (min=${statMin}, avg=${statAvg}, p50=${statP50}, p95=${statP95}, p99=${statP99}, max=${statMax})`);
    } else if (count === 1 && !(statMax - statMin <= 1e-6)) {
      safeAppendArray(issues, `${label} stats must all be equal within 1e-6 when count=1 (min=${statMin}, avg=${statAvg}, p50=${statP50}, p95=${statP95}, p99=${statP99}, max=${statMax})`);
    }
  } else if (count === 0) {
    if (statValues.some((v) => v !== 0)) {
      safeAppendArray(issues, `${label} stats must all be 0 when count=0`);
    }
  } else if (statValues.some((v) => v < 0)) {
    safeAppendArray(issues, `${label} stats must not be negative (min=${statMin}, avg=${statAvg}, p50=${statP50}, p95=${statP95}, p99=${statP99}, max=${statMax})`);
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
function checkSimActiveSubsetSumBounds(
  cfw: PercentileStats,
  simActive: PercentileStats,
  frozenFrames: number,
  label: string,
  simActivePath: string,
  cfwPath: string,
  frozenFieldName: string,
  issues: string[],
): void {
  const EPS = 1e-6;
  const subsetSumTol = (cfw.count + simActive.count + frozenFrames) * 0.0005 + EPS;
  const totalSum = cfw.count * cfw.avg;
  const activeSum = simActive.count * simActive.avg;
  const minCombinedSum = activeSum + frozenFrames * cfw.min;
  const maxCombinedSum = activeSum + frozenFrames * cfw.max;
  const upperBoundSum = totalSum + subsetSumTol;
  const lowerBoundSum = totalSum - subsetSumTol;
  if (
    !Number.isFinite(subsetSumTol) ||
    !Number.isFinite(totalSum) ||
    !Number.isFinite(minCombinedSum) ||
    !Number.isFinite(maxCombinedSum) ||
    !Number.isFinite(upperBoundSum) ||
    !Number.isFinite(lowerBoundSum)
  ) {
    safeAppendArray(issues, `${label}: ${simActivePath} subset-sum overflow (count=${cfw.count}, cfw.avg=${cfw.avg}, simActive.avg=${simActive.avg})`);
  } else {
    if (minCombinedSum > upperBoundSum) {
      const impliedFrozenAvg = (totalSum - activeSum) / frozenFrames;
      safeAppendArray(issues, `${label}: ${simActivePath}.avg=${simActive.avg} violates subset-sum lower bound against ${cfwPath} (count=${cfw.count}, avg=${cfw.avg}, min=${cfw.min}, ${frozenFieldName}=${frozenFrames}, impliedFrozenAvg=${roundMetric(impliedFrozenAvg, 3)}ms)`);
    }
    if (maxCombinedSum < lowerBoundSum) {
      const impliedFrozenAvg = (totalSum - activeSum) / frozenFrames;
      safeAppendArray(issues, `${label}: ${simActivePath}.avg=${simActive.avg} violates subset-sum upper bound against ${cfwPath} (count=${cfw.count}, avg=${cfw.avg}, max=${cfw.max}, ${frozenFieldName}=${frozenFrames}, impliedFrozenAvg=${roundMetric(impliedFrozenAvg, 3)}ms)`);
    }
  }
}

export function validateSimActiveCombatFrameWorkMs(
  r: PlaytestRunReport,
  label: string,
): string[] {
  const invalidReportMsg = describeInvalidReportSections(r, label, ['gameplay', 'performance']);
  if (invalidReportMsg !== null) {
    return [invalidReportMsg];
  }
  const issues: string[] = [];
  const cfw = readOwnField(r.performance, 'combatFrameWorkMs') as PercentileStats | null | undefined;
  const simActive = readOwnField(r.performance, 'simActiveCombatFrameWorkMs') as
    | PercentileStats
    | null
    | undefined;
  const combatFrames = readOwnField(r.gameplay, 'combatFrames');
  const hitstopFrozen = readOwnField(r.performance, 'hitstopFrozenFrames');
  const hitstopFrozenRatio = readOwnField(r.performance, 'hitstopFrozenFrameRatio');
  const validCombatFrames = isValidNonNegativeInt(combatFrames);
  const validHitstopFrozen = isValidNonNegativeInt(hitstopFrozen);
  const validHitstopFrozenRatio =
    typeof hitstopFrozenRatio === 'number' &&
    Number.isFinite(hitstopFrozenRatio) &&
    hitstopFrozenRatio >= 0 &&
    hitstopFrozenRatio <= 1;

  if (!validCombatFrames) {
    safeAppendArray(issues, `${label}: gameplay.combatFrames=${formatSafeValue(combatFrames)} (must be finite non-negative integer)`);
  }
  if (!validHitstopFrozen) {
    safeAppendArray(issues, `${label}: performance.hitstopFrozenFrames=${formatSafeValue(hitstopFrozen)} (must be finite non-negative integer)`);
  }
  if (validCombatFrames && validHitstopFrozen && hitstopFrozen > combatFrames) {
    safeAppendArray(issues, `${label}: performance.hitstopFrozenFrames=${hitstopFrozen} exceeds gameplay.combatFrames=${combatFrames}`);
  }
  if (!validHitstopFrozenRatio) {
    safeAppendArray(issues, `${label}: performance.hitstopFrozenFrameRatio=${formatSafeValue(hitstopFrozenRatio)} (must be finite number in [0, 1])`);
  }
  if (validCombatFrames && validHitstopFrozenRatio) {
    if (combatFrames === 0) {
      if (hitstopFrozenRatio !== 0) {
        safeAppendArray(issues, `${label}: performance.hitstopFrozenFrameRatio=${hitstopFrozenRatio} must be 0 when combatFrames=0`);
      }
    } else if (validHitstopFrozen && hitstopFrozen <= combatFrames) {
      const expectedRatio = hitstopFrozen / combatFrames;
      if (Math.abs(hitstopFrozenRatio - expectedRatio) > 0.002) {
        safeAppendArray(issues, `${label}: performance.hitstopFrozenFrameRatio=${hitstopFrozenRatio} mismatches hitstopFrozenFrames/combatFrames=${roundMetric(expectedRatio, 4)} (${hitstopFrozen}/${combatFrames})`);
      }
    }
  }

  const cfwIssues = validateFrameWorkStats(cfw, `${label}: performance.combatFrameWorkMs`, {
    requirePositiveCount: validCombatFrames && combatFrames > 0,
    ...(validCombatFrames ? { expectedCount: combatFrames } : {}),
  });
  safeAppendAll(issues, cfwIssues);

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
  safeAppendAll(issues, simActiveIssues);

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
        safeAppendArray(mismatched, `count(${simActive.count} vs ${cfw.count})`);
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
          safeAppendArray(mismatched, `${k}(${simActive[k]} vs ${cfw[k]})`);
        }
      }
      if (mismatched.length > 0) {
        safeAppendArray(issues, `${label}: performance.simActiveCombatFrameWorkMs must equal performance.combatFrameWorkMs when hitstopFrozenFrames=0 (${mismatched.join(', ')})`);
      }
    } else if (simActive.count > 0) {
      if (simActive.min < cfw.min - EPS) {
        safeAppendArray(issues, `${label}: performance.simActiveCombatFrameWorkMs.min=${simActive.min} is below performance.combatFrameWorkMs.min=${cfw.min}`);
      }
      if (simActive.max > cfw.max + EPS) {
        safeAppendArray(issues, `${label}: performance.simActiveCombatFrameWorkMs.max=${simActive.max} exceeds performance.combatFrameWorkMs.max=${cfw.max}`);
      }
      checkSimActiveSubsetSumBounds(
        cfw,
        simActive,
        hitstopFrozen,
        label,
        'performance.simActiveCombatFrameWorkMs',
        'combatFrameWorkMs',
        'hitstopFrozenFrames',
        issues,
      );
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
  const invalidReportMsg = describeInvalidReportSections(r, label, ['gameplay']);
  if (invalidReportMsg !== null) {
    return [invalidReportMsg];
  }
  const issues: string[] = [];
  const g = readOwnField(r, 'gameplay');
  const ownCombatFrames = readOwnField(g, 'combatFrames');
  const validCombatFrames = isValidNonNegativeInt(ownCombatFrames);
  if (!validCombatFrames) {
    safeAppendArray(issues, `${label}: gameplay.combatFrames=${formatSafeValue(ownCombatFrames)} (must be finite non-negative integer)`);
  }

  const ownThrottleTierFrames = readOwnField(g, 'throttleTierFrames');
  if (!hasValidThrottleTierFrames(ownThrottleTierFrames)) {
    safeAppendArray(issues, `${label}: throttleTierFrames=${formatSafeValue(ownThrottleTierFrames)} (must be 4 non-negative ints)`);
  } else {
    const tierSum =
      ownThrottleTierFrames[0] +
      ownThrottleTierFrames[1] +
      ownThrottleTierFrames[2] +
      ownThrottleTierFrames[3];
    if (!Number.isFinite(tierSum)) {
      safeAppendArray(issues, `${label}: throttleTierFrames sum=${formatSafeValue(tierSum)} (must be finite non-negative integer)`);
    } else if (validCombatFrames) {
      if (ownCombatFrames > 0) {
        if (Math.abs(tierSum - ownCombatFrames) > 1) {
          safeAppendArray(issues, `${label}: throttleTierFrames sum=${tierSum} mismatches combatFrames=${ownCombatFrames} (|diff| > 1)`);
        }
      } else if (tierSum !== 0) {
        safeAppendArray(issues, `${label}: throttleTierFrames sum=${tierSum} must be 0 when combatFrames=0`);
      }
    }
  }

  const ownRedlineFrames = readOwnField(g, 'redlineFrames');
  const ownRedlineRatio = readOwnField(g, 'redlineFrameRatio');
  const validRedlineFrames = isValidNonNegativeInt(ownRedlineFrames);
  const validRedlineRatio =
    typeof ownRedlineRatio === 'number' &&
    Number.isFinite(ownRedlineRatio) &&
    ownRedlineRatio >= 0 &&
    ownRedlineRatio <= 1;

  if (!validRedlineFrames) {
    safeAppendArray(issues, `${label}: redlineFrames=${formatSafeValue(ownRedlineFrames)} (must be finite non-negative integer)`);
  }
  if (!validRedlineRatio) {
    safeAppendArray(issues, `${label}: redlineFrameRatio=${formatSafeValue(ownRedlineRatio)} (must be finite number in [0, 1])`);
  }

  if (validCombatFrames && validRedlineFrames && validRedlineRatio) {
    if (ownCombatFrames === 0) {
      if (ownRedlineFrames !== 0 || ownRedlineRatio !== 0) {
        safeAppendArray(issues, `${label}: redlineFrames=${ownRedlineFrames} / redlineFrameRatio=${ownRedlineRatio} must be 0 when combatFrames=0`);
      }
    } else if (ownRedlineFrames <= ownCombatFrames) {
      const expectedRatio = ownRedlineFrames / ownCombatFrames;
      if (Math.abs(ownRedlineRatio - expectedRatio) > 0.002) {
        safeAppendArray(issues, `${label}: redlineFrameRatio=${ownRedlineRatio} mismatches redlineFrames/combatFrames=${roundMetric(expectedRatio, 4)} (${ownRedlineFrames}/${ownCombatFrames})`);
      }
    } else {
      safeAppendArray(issues, `${label}: redlineFrames=${ownRedlineFrames} exceeds combatFrames=${ownCombatFrames}`);
    }
  }

  const ownOverheatCount = readOwnField(g, 'overheatCount');
  const validOverheatCount = isValidNonNegativeInt(ownOverheatCount);
  if (!validOverheatCount) {
    safeAppendArray(issues, `${label}: overheatCount=${formatSafeValue(ownOverheatCount)} (must be finite non-negative integer)`);
  }

  const ownOverheatedFrames = readOwnField(g, 'overheatedFrames');
  const ownOverheatedRatio = readOwnField(g, 'overheatedFrameRatio');
  const validOverheatedFrames = isValidNonNegativeInt(ownOverheatedFrames);
  const validOverheatedRatio =
    typeof ownOverheatedRatio === 'number' &&
    Number.isFinite(ownOverheatedRatio) &&
    ownOverheatedRatio >= 0 &&
    ownOverheatedRatio <= 1;

  if (!validOverheatedFrames) {
    safeAppendArray(issues, `${label}: overheatedFrames=${formatSafeValue(ownOverheatedFrames)} (must be finite non-negative integer)`);
  }
  if (!validOverheatedRatio) {
    safeAppendArray(issues, `${label}: overheatedFrameRatio=${formatSafeValue(ownOverheatedRatio)} (must be finite number in [0, 1])`);
  }

  if (validCombatFrames && validOverheatedFrames) {
    if (ownCombatFrames === 0) {
      if (ownOverheatedFrames !== 0) {
        safeAppendArray(issues, `${label}: overheatedFrames=${ownOverheatedFrames} must be 0 when combatFrames=0`);
      }
    } else if (ownOverheatedFrames > ownCombatFrames) {
      safeAppendArray(issues, `${label}: overheatedFrames=${ownOverheatedFrames} exceeds combatFrames=${ownCombatFrames}`);
    }
  }

  if (validCombatFrames && validOverheatedRatio) {
    if (ownCombatFrames === 0) {
      if (ownOverheatedRatio !== 0) {
        safeAppendArray(issues, `${label}: overheatedFrameRatio=${ownOverheatedRatio} must be 0 when combatFrames=0`);
      }
    } else if (validOverheatedFrames && ownOverheatedFrames <= ownCombatFrames) {
      const expectedRatio = ownOverheatedFrames / ownCombatFrames;
      if (Math.abs(ownOverheatedRatio - expectedRatio) > 0.002) {
        safeAppendArray(issues, `${label}: overheatedFrameRatio=${ownOverheatedRatio} mismatches overheatedFrames/combatFrames=${roundMetric(expectedRatio, 4)} (${ownOverheatedFrames}/${ownCombatFrames})`);
      }
    }
  }

  if (
    validCombatFrames &&
    validRedlineFrames &&
    validOverheatedFrames &&
    ownRedlineFrames + ownOverheatedFrames > ownCombatFrames
  ) {
    safeAppendArray(issues, `${label}: redlineFrames(${ownRedlineFrames}) + overheatedFrames(${ownOverheatedFrames}) = ${ownRedlineFrames + ownOverheatedFrames} exceeds combatFrames=${ownCombatFrames} (mutually exclusive)`);
  }

  if (
    validOverheatCount &&
    validOverheatedFrames &&
    ownOverheatCount === 0 &&
    ownOverheatedFrames !== 0
  ) {
    safeAppendArray(issues, `${label}: overheatedFrames=${ownOverheatedFrames} must be 0 when overheatCount=0`);
  }

  if (validCombatFrames && ownCombatFrames === 0) {
    const ownThrottleDownCount = readOwnField(g, 'throttleDownCount');
    if (!isValidSafeNonNegativeInt(ownThrottleDownCount) || ownThrottleDownCount !== 0) {
      safeAppendArray(issues, `${label}: throttleDownCount=${formatSafeValue(ownThrottleDownCount)} must be 0 when combatFrames=0`);
    }
    const ownThrottleUpCount = readOwnField(g, 'throttleUpCount');
    if (!isValidSafeNonNegativeInt(ownThrottleUpCount) || ownThrottleUpCount !== 0) {
      safeAppendArray(issues, `${label}: throttleUpCount=${formatSafeValue(ownThrottleUpCount)} must be 0 when combatFrames=0`);
    }
    const ownObservedThrottleChanges = readOwnField(g, 'observedThrottleChanges');
    if (
      !isValidSafeNonNegativeInt(ownObservedThrottleChanges) ||
      ownObservedThrottleChanges !== 0
    ) {
      safeAppendArray(issues, `${label}: observedThrottleChanges=${formatSafeValue(ownObservedThrottleChanges)} must be 0 when combatFrames=0`);
    }
  }

  return issues;
}

function hasValidVictoryHp(gameplay: PlaytestGameplayMetrics): boolean {
  const finalHp = readOwnField(gameplay, 'finalHp');
  const maxHp = readOwnField(gameplay, 'maxHp');
  return (
    typeof finalHp === 'number' &&
    Number.isFinite(finalHp) &&
    typeof maxHp === 'number' &&
    Number.isFinite(maxHp) &&
    maxHp > 0 &&
    finalHp > 0 &&
    finalHp <= maxHp + 1e-6
  );
}

function validateGameplayRenderedFramesBounds(
  mode: unknown,
  outcome: unknown,
  renderedFrames: unknown,
  warmupFrames: unknown,
  measuredFrames: unknown,
  label: string,
): string[] {
  const issues: string[] = [];
  if (!isValidSafeNonNegativeInt(renderedFrames)) {
    safeAppendArray(issues, `${label}: gameplay.renderedFrames=${formatSafeValue(renderedFrames)} (must be finite non-negative integer)`);
    return issues;
  }
  const validWarmup = isValidSafeNonNegativeInt(warmupFrames);
  const validMeasured = isValidSafeNonNegativeInt(measuredFrames);
  if (!validWarmup && isValidNonNegativeInt(warmupFrames)) {
    safeAppendArray(issues, `${label}: gameplay.warmupFrames=${warmupFrames} exceeds safe integer range`);
  }
  if (!validMeasured && isValidNonNegativeInt(measuredFrames)) {
    safeAppendArray(issues, `${label}: gameplay.measuredFrames=${measuredFrames} exceeds safe integer range`);
  }
  if (validWarmup && warmupFrames > renderedFrames) {
    safeAppendArray(issues, `${label}: gameplay.warmupFrames=${warmupFrames} exceeds gameplay.renderedFrames=${renderedFrames}`);
    return issues;
  }
  if (!validWarmup || !validMeasured) {
    return issues;
  }
  const expectedRenderedFrames = warmupFrames + measuredFrames;
  if (!Number.isSafeInteger(expectedRenderedFrames)) {
    safeAppendArray(issues, `${label}: gameplay.renderedFrames=${renderedFrames} or warmupFrames(${warmupFrames}) + measuredFrames(${measuredFrames}) exceeds safe integer range`);
  } else if (renderedFrames < expectedRenderedFrames) {
    safeAppendArray(issues, `${label}: gameplay.renderedFrames=${renderedFrames} is below warmupFrames(${warmupFrames}) + measuredFrames(${measuredFrames}) = ${expectedRenderedFrames}`);
  } else {
    const renderedDelta = renderedFrames - expectedRenderedFrames;
    if (mode === 'stress' || outcome === 'stress_complete' || outcome === 'timeout') {
      if (renderedDelta !== 0) {
        safeAppendArray(issues, `${label}: gameplay.renderedFrames=${renderedFrames} mismatches warmupFrames(${warmupFrames}) + measuredFrames(${measuredFrames}) = ${expectedRenderedFrames} (delta=${renderedDelta} must be 0 for mode=${formatSafeValue(mode)}, outcome=${formatSafeValue(outcome)})`);
      }
    } else if (mode === 'normal' && outcome === 'victory') {
      if (renderedDelta > 320) {
        safeAppendArray(issues, `${label}: gameplay.renderedFrames=${renderedFrames} exceeds warmupFrames(${warmupFrames}) + measuredFrames(${measuredFrames}) = ${expectedRenderedFrames} by ${renderedDelta} frames (max 320 end-phase settlement frames for mode=normal, outcome=victory)`);
      }
    } else if (mode === 'normal' && outcome === 'defeat') {
      if (renderedDelta > 60) {
        safeAppendArray(issues, `${label}: gameplay.renderedFrames=${renderedFrames} exceeds warmupFrames(${warmupFrames}) + measuredFrames(${measuredFrames}) = ${expectedRenderedFrames} by ${renderedDelta} frames (max 60 end-phase settlement frames for mode=normal, outcome=defeat)`);
      }
    } else if (renderedDelta !== 0) {
      safeAppendArray(issues, `${label}: gameplay.renderedFrames=${renderedFrames} mismatches warmupFrames(${warmupFrames}) + measuredFrames(${measuredFrames}) = ${expectedRenderedFrames} (delta=${renderedDelta} requires own mode=normal and outcome=victory|defeat)`);
    }
  }
  return issues;
}

/**
 * [R94-6] Shared single-run integrity validator for `gameplay.bossEncountered`,
 * `gameplay.bossDisplayName`, `gameplay.bossEncounters`, and `gameplay.deathContext`
 * (strict plain-object checks, own-property domain checks, cross-field consistency with
 * `outcome`/`finalTide`/`finalTick`/`effectiveStartTide`, and cardinality bounds).
 */
export function validateBossAndDeathContextIntegrity(
  r: PlaytestRunReport,
  label: string,
  options?: {
    readonly requireDeathContextOnDefeat?: boolean;
    readonly requireSeenAshlingKinds?: boolean;
  },
): string[] {
  const invalidReportMsg = describeInvalidReportSections(r, label, ['gameplay']);
  if (invalidReportMsg !== null) {
    return [invalidReportMsg];
  }
  const issues: string[] = [];
  const optRec = isPlainObject(options) ? options : null;
  const requireDeathContextOnDefeat = readOwnField(optRec, 'requireDeathContextOnDefeat') !== false;
  const requireSeenAshlingKinds = readOwnField(optRec, 'requireSeenAshlingKinds') !== false;
  const g = readOwnField(r, 'gameplay');

  const ownOutcome = readOwnField(g, 'outcome');
  const ownFinalTide = readOwnField(g, 'finalTide');
  const validFinalTide = isValidSafeNonNegativeInt(ownFinalTide) && ownFinalTide >= 1;
  const ownFinalTick = readOwnField(g, 'finalTick');
  const validFinalTick = isValidSafeNonNegativeInt(ownFinalTick);
  const ownStartTide = readOwnField(g, 'startTide');
  const ownRequestedStartTide = readOwnField(g, 'requestedStartTide');
  let effectiveStartTide: number | null = null;
  for (const candidate of [ownStartTide, ownRequestedStartTide]) {
    if (
      typeof candidate === 'number' &&
      Number.isSafeInteger(candidate) &&
      candidate >= 2 &&
      candidate <= 20 &&
      (effectiveStartTide === null || candidate > effectiveStartTide)
    ) {
      effectiveStartTide = candidate;
    }
  }

  // 1. Boss encounter & display-name integrity
  const ownBossEncountered = readOwnField(g, 'bossEncountered');
  const validBossEncountered = typeof ownBossEncountered === 'boolean';
  if (!validBossEncountered) {
    safeAppendArray(issues, `${label}: gameplay.bossEncountered=${formatSafeValue(ownBossEncountered)} (must be boolean)`);
  }
  const hasOwnBossDisplayName = hasOwnField(g, 'bossDisplayName');
  const ownBossDisplayName = readOwnField(g, 'bossDisplayName');
  const validBossDisplayName =
    hasOwnBossDisplayName &&
    (ownBossDisplayName === null || isValidExactTrimmedNonEmptyString(ownBossDisplayName));
  if (!validBossDisplayName) {
    safeAppendArray(issues, `${label}: gameplay.bossDisplayName=${hasOwnBossDisplayName ? formatSafeValue(ownBossDisplayName) : '<missing>'} (must be null or non-empty trimmed string)`);
  }

  const validEncounters: Array<{
    readonly tide: number;
    readonly displayName: string;
    readonly defeated: boolean;
    readonly maxFormSeen: number;
    readonly minHpRatio: number | null;
  }> = [];
  const validEncounterDisplayNames: string[] = [];
  let allEncounterNamesValid = true;

  const ownBossEncounters = readOwnField(g, 'bossEncounters');
  if (!isSafePlainArray(ownBossEncounters)) {
    safeAppendArray(issues, `${label}: gameplay.bossEncounters must be an array (got ${formatSafeValue(ownBossEncounters)})`);
    allEncounterNamesValid = false;
  } else if (ownBossEncounters.length > MAX_ENDLESS_TIDE_CAP) {
    safeAppendArray(issues, `${label}: gameplay.bossEncounters.length=${ownBossEncounters.length} exceeds max ${MAX_ENDLESS_TIDE_CAP}`);
    allEncounterNamesValid = false;
  } else {
    if (validBossEncountered && ownBossEncountered !== (ownBossEncounters.length > 0)) {
      safeAppendArray(issues, `${label}: gameplay.bossEncountered=${String(ownBossEncountered)} mismatches gameplay.bossEncounters.length=${ownBossEncounters.length}`);
    }
    const maxBossErrs = 8;
    let badBossEntries = 0;
    let prevBossTide: number | null = null;
    let prevFirstSeenTick: number | null = null;
    let prevBossEndTick: number | null = null;
    let prevLastSeenTick: number | null = null;
    const pushBossIssue = (msg: string): void => {
      if (badBossEntries < maxBossErrs) {
        safeAppendArray(issues, msg);
      }
    };
    for (let bi = 0; bi < ownBossEncounters.length; bi += 1) {
      if (!Object.prototype.hasOwnProperty.call(ownBossEncounters, bi)) {
        pushBossIssue(`${label}: gameplay.bossEncounters[${bi}] is a sparse hole`);
        badBossEntries += 1;
        allEncounterNamesValid = false;
        continue;
      }
      const enc: unknown = ownBossEncounters[bi];
      if (!isStrictPlainObject(enc)) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}] must be a plain object (got ${formatSafeValue(enc)})`,
        );
        badBossEntries += 1;
        allEncounterNamesValid = false;
        continue;
      }
      let entryBad = false;
      const encTide = readOwnField(enc, 'tide');
      const validEncTide =
        isValidSafeNonNegativeInt(encTide) && encTide >= 1 && encTide <= MAX_ENDLESS_TIDE_CAP;
      if (!validEncTide) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].tide=${formatSafeValue(encTide)} (must be positive safe integer in [1, ${MAX_ENDLESS_TIDE_CAP}])`,
        );
        entryBad = true;
      } else {
        if (prevBossTide !== null && encTide <= prevBossTide) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].tide=${encTide} must be strictly ascending after tide=${prevBossTide}`,
          );
          entryBad = true;
        } else {
          prevBossTide = encTide;
        }
        if (effectiveStartTide !== null && encTide < effectiveStartTide) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].tide=${encTide} is below effective startTide=${effectiveStartTide}`,
          );
          entryBad = true;
        }
        if (validFinalTide && encTide > ownFinalTide) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].tide=${encTide} exceeds gameplay.finalTide=${ownFinalTide}`,
          );
          entryBad = true;
        }
      }

      const encName = readOwnField(enc, 'displayName');
      const validEncName = isValidExactTrimmedNonEmptyString(encName);
      if (!validEncName) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].displayName=${formatSafeValue(encName)} (must be non-empty trimmed string)`,
        );
        entryBad = true;
        allEncounterNamesValid = false;
      } else {
        safeAppendArray(validEncounterDisplayNames, encName);
      }

      const encFirstSeen = readOwnField(enc, 'firstSeenTick');
      const validFirstSeen = isValidSafeNonNegativeInt(encFirstSeen);
      let firstSeenOrderBad = false;
      if (!validFirstSeen) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].firstSeenTick=${formatSafeValue(encFirstSeen)} (must be non-negative safe integer)`,
        );
        entryBad = true;
      } else {
        if (prevFirstSeenTick !== null && encFirstSeen < prevFirstSeenTick) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].firstSeenTick=${encFirstSeen} is below previous firstSeenTick=${prevFirstSeenTick}`,
          );
          entryBad = true;
          firstSeenOrderBad = true;
        } else {
          prevFirstSeenTick = encFirstSeen;
        }
        if (!firstSeenOrderBad && prevBossEndTick !== null && encFirstSeen < prevBossEndTick) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].firstSeenTick=${encFirstSeen} is below previous boss completion tick=${prevBossEndTick}`,
          );
          entryBad = true;
          firstSeenOrderBad = true;
        }
        if (validFinalTick && encFirstSeen > ownFinalTick) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].firstSeenTick=${encFirstSeen} exceeds gameplay.finalTick=${ownFinalTick}`,
          );
          entryBad = true;
        }
      }

      // Optional lastSeenTick check (defensive: if present, enforce monotonic [firstSeenTick, finalTick])
      const hasOwnLastSeen =
        hasOwnField(enc, 'lastSeenTick') && readOwnField(enc, 'lastSeenTick') !== undefined;
      const encLastSeen = hasOwnLastSeen ? readOwnField(enc, 'lastSeenTick') : undefined;
      const validLastSeen = hasOwnLastSeen && isValidSafeNonNegativeInt(encLastSeen);
      if (hasOwnLastSeen) {
        if (!validLastSeen) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].lastSeenTick=${formatSafeValue(encLastSeen)} (must be non-negative safe integer)`,
          );
          entryBad = true;
        } else {
          if (validFirstSeen && encLastSeen < encFirstSeen) {
            pushBossIssue(
              `${label}: gameplay.bossEncounters[${bi}].lastSeenTick=${encLastSeen} is below firstSeenTick=${encFirstSeen}`,
            );
            entryBad = true;
          }
          if (prevLastSeenTick !== null && encLastSeen < prevLastSeenTick) {
            pushBossIssue(
              `${label}: gameplay.bossEncounters[${bi}].lastSeenTick=${encLastSeen} is below previous lastSeenTick=${prevLastSeenTick}`,
            );
            entryBad = true;
          } else {
            prevLastSeenTick = encLastSeen;
          }
          if (validFinalTick && encLastSeen > ownFinalTick) {
            pushBossIssue(
              `${label}: gameplay.bossEncounters[${bi}].lastSeenTick=${encLastSeen} exceeds gameplay.finalTick=${ownFinalTick}`,
            );
            entryBad = true;
          }
        }
      }

      const encDefeated = readOwnField(enc, 'defeated');
      const validDefeated = typeof encDefeated === 'boolean';
      if (!validDefeated) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].defeated=${formatSafeValue(encDefeated)} (must be boolean)`,
        );
        entryBad = true;
      } else if (encDefeated === false) {
        if (ownOutcome === 'victory') {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].defeated=false (must be true for outcome=victory)`,
          );
          entryBad = true;
        }
        if (validEncTide && validFinalTide && encTide < ownFinalTide) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].defeated=false at past tide=${encTide} < gameplay.finalTide=${ownFinalTide} (must be defeated before advancing past tide)`,
          );
          entryBad = true;
        }
      }

      const hasOwnDefeatedTick = hasOwnField(enc, 'defeatedTick');
      const encDefeatedTick = readOwnField(enc, 'defeatedTick');
      let validDefeatedTick = false;
      if (!hasOwnDefeatedTick) {
        pushBossIssue(`${label}: gameplay.bossEncounters[${bi}].defeatedTick is missing`);
        entryBad = true;
      } else if (encDefeated === false) {
        if (encDefeatedTick !== null) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].defeatedTick=${formatSafeValue(encDefeatedTick)} (must be null when defeated=false)`,
          );
          entryBad = true;
        }
      } else if (encDefeated === true) {
        if (!isValidSafeNonNegativeInt(encDefeatedTick)) {
          pushBossIssue(
            `${label}: gameplay.bossEncounters[${bi}].defeatedTick=${formatSafeValue(encDefeatedTick)} (must be non-negative safe integer when defeated=true)`,
          );
          entryBad = true;
        } else {
          validDefeatedTick = true;
          if (validFirstSeen && encDefeatedTick < encFirstSeen) {
            pushBossIssue(
              `${label}: gameplay.bossEncounters[${bi}].defeatedTick=${encDefeatedTick} is below firstSeenTick=${encFirstSeen}`,
            );
            entryBad = true;
          }
          if (validLastSeen && encDefeatedTick > encLastSeen) {
            pushBossIssue(
              `${label}: gameplay.bossEncounters[${bi}].defeatedTick=${encDefeatedTick} exceeds lastSeenTick=${encLastSeen}`,
            );
            entryBad = true;
          }
          if (!validFirstSeen && prevBossEndTick !== null && encDefeatedTick < prevBossEndTick) {
            pushBossIssue(
              `${label}: gameplay.bossEncounters[${bi}].defeatedTick=${encDefeatedTick} is below previous boss completion tick=${prevBossEndTick}`,
            );
            entryBad = true;
          }
          if (validFinalTick && encDefeatedTick > ownFinalTick) {
            pushBossIssue(
              `${label}: gameplay.bossEncounters[${bi}].defeatedTick=${encDefeatedTick} exceeds gameplay.finalTick=${ownFinalTick}`,
            );
            entryBad = true;
          }
        }
      } else if (encDefeatedTick !== null && !isValidSafeNonNegativeInt(encDefeatedTick)) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].defeatedTick=${formatSafeValue(encDefeatedTick)} (must be null or non-negative safe integer)`,
        );
        entryBad = true;
      }

      let candidateEndTick: number | null = validFirstSeen ? encFirstSeen : null;
      if (validDefeatedTick && (candidateEndTick === null || (encDefeatedTick as number) > candidateEndTick)) {
        candidateEndTick = encDefeatedTick as number;
      }
      if (validLastSeen && (candidateEndTick === null || encLastSeen > candidateEndTick)) {
        candidateEndTick = encLastSeen;
      }
      if (candidateEndTick !== null && (prevBossEndTick === null || candidateEndTick >= prevBossEndTick)) {
        prevBossEndTick = candidateEndTick;
      }

      const encMinHp = readOwnField(enc, 'minHpRatio');
      const validMinHp =
        typeof encMinHp === 'number' && Number.isFinite(encMinHp) && encMinHp >= 0 && encMinHp <= 1;
      if (!validMinHp) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].minHpRatio=${formatSafeValue(encMinHp)} (must be finite number in [0, 1])`,
        );
        entryBad = true;
      } else if (encDefeated === true && encMinHp !== 0) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].minHpRatio=${encMinHp} (must be 0 when defeated=true)`,
        );
        entryBad = true;
      }

      const encMaxForm = readOwnField(enc, 'maxFormSeen');
      const validMaxForm = isValidSafeNonNegativeInt(encMaxForm) && encMaxForm >= 1;
      if (!validMaxForm) {
        pushBossIssue(
          `${label}: gameplay.bossEncounters[${bi}].maxFormSeen=${formatSafeValue(encMaxForm)} (must be positive safe integer >= 1)`,
        );
        entryBad = true;
      }

      if (validEncTide && validEncName && validDefeated && validMaxForm) {
        safeAppendArray(validEncounters, {
          tide: encTide,
          displayName: encName,
          defeated: encDefeated,
          maxFormSeen: encMaxForm,
          minHpRatio: validMinHp ? encMinHp : null,
        });
      }

      if (entryBad) {
        badBossEntries += 1;
      }
    }
  }

  const hasEncounters = isSafePlainArray(ownBossEncounters) && ownBossEncounters.length > 0;
  const emptyEncounters = isSafePlainArray(ownBossEncounters) && ownBossEncounters.length === 0;
  if (validBossDisplayName) {
    if ((validBossEncountered && ownBossEncountered === false) || emptyEncounters) {
      if (ownBossDisplayName !== null) {
        safeAppendArray(issues, `${label}: gameplay.bossDisplayName=${formatSafeValue(ownBossDisplayName)} (must be null when bossEncountered=false or bossEncounters is empty)`);
      }
    } else if ((validBossEncountered && ownBossEncountered === true) || hasEncounters) {
      if (ownBossDisplayName === null) {
        safeAppendArray(issues, `${label}: gameplay.bossDisplayName=null (must be non-empty trimmed string when bossEncountered=true)`);
      } else if (
        hasEncounters &&
        allEncounterNamesValid &&
        validEncounterDisplayNames.length > 0 &&
        !validEncounterDisplayNames.includes(ownBossDisplayName)
      ) {
        safeAppendArray(issues, `${label}: gameplay.bossDisplayName=${formatSafeValue(ownBossDisplayName)} does not match any gameplay.bossEncounters displayName ([${validEncounterDisplayNames.join(', ')}])`);
      }
    }
  }

  // 2. deathContext integrity
  const hasOwnDeathCtx = hasOwnField(g, 'deathContext');
  const ownDeathCtx = readOwnField(g, 'deathContext');
  if (!hasOwnDeathCtx || ownDeathCtx === undefined) {
    safeAppendArray(issues, `${label}: gameplay.deathContext is missing (must be null or plain object)`);
    return issues;
  }
  if (ownDeathCtx === null) {
    if (requireDeathContextOnDefeat && ownOutcome === 'defeat') {
      safeAppendArray(issues, `${label}: gameplay.deathContext=null (must be non-null plain object for outcome=defeat)`);
    }
    return issues;
  }

  if (
    ownOutcome === 'victory' ||
    ownOutcome === 'stress_complete' ||
    ownOutcome === 'timeout'
  ) {
    safeAppendArray(issues, `${label}: gameplay.deathContext must be null for gameplay.outcome=${ownOutcome}`);
  }
  if (!isStrictPlainObject(ownDeathCtx)) {
    safeAppendArray(issues, `${label}: gameplay.deathContext must be a plain object or null (got ${formatSafeValue(ownDeathCtx)})`);
    return issues;
  }

  const dcTick = readOwnField(ownDeathCtx, 'tick');
  if (!isValidSafeNonNegativeInt(dcTick)) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.tick=${formatSafeValue(dcTick)} (must be non-negative safe integer)`);
  } else if (validFinalTick && dcTick > ownFinalTick) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.tick=${dcTick} exceeds gameplay.finalTick=${ownFinalTick}`);
  }

  const dcTide = readOwnField(ownDeathCtx, 'tide');
  if (!isValidSafeNonNegativeInt(dcTide) || dcTide < 1 || dcTide > MAX_ENDLESS_TIDE_CAP) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.tide=${formatSafeValue(dcTide)} (must be positive safe integer in [1, ${MAX_ENDLESS_TIDE_CAP}])`);
  } else {
    if (effectiveStartTide !== null && dcTide < effectiveStartTide) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.tide=${dcTide} is below effective startTide=${effectiveStartTide}`);
    }
    if (validFinalTide && dcTide > ownFinalTide) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.tide=${dcTide} exceeds gameplay.finalTide=${ownFinalTide}`);
    } else if (ownOutcome === 'defeat' && validFinalTide && dcTide !== ownFinalTide) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.tide=${dcTide} must equal gameplay.finalTide=${ownFinalTide} for outcome=defeat`);
    }
  }

  const dcOverheated = readOwnField(ownDeathCtx, 'turretOverheated');
  if (typeof dcOverheated !== 'boolean') {
    safeAppendArray(issues, `${label}: gameplay.deathContext.turretOverheated=${formatSafeValue(dcOverheated)} (must be boolean)`);
  }

  const dcHeatRatio = readOwnField(ownDeathCtx, 'turretHeatRatio');
  if (typeof dcHeatRatio !== 'number' || !Number.isFinite(dcHeatRatio) || dcHeatRatio < 0) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.turretHeatRatio=${formatSafeValue(dcHeatRatio)} (must be finite number >= 0)`);
  }

  const dcThrottleTier = readOwnField(ownDeathCtx, 'throttleTier');
  if (!isValidSafeNonNegativeInt(dcThrottleTier) || dcThrottleTier > 3) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.throttleTier=${formatSafeValue(dcThrottleTier)} (must be integer in [0, 3])`);
  }

  const dcActiveCount = readOwnField(ownDeathCtx, 'activeAsherCount');
  const validActiveCount = isValidSafeNonNegativeInt(dcActiveCount);
  if (!validActiveCount) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.activeAsherCount=${formatSafeValue(dcActiveCount)} (must be non-negative safe integer)`);
  }

  const dcReserveCount = readOwnField(ownDeathCtx, 'reserveCount');
  if (!isValidSafeNonNegativeInt(dcReserveCount)) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.reserveCount=${formatSafeValue(dcReserveCount)} (must be non-negative safe integer)`);
  }

  const dcBossAlive = readOwnField(ownDeathCtx, 'bossAlive');
  const validDcBossAlive = typeof dcBossAlive === 'boolean';
  if (!validDcBossAlive) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossAlive=${formatSafeValue(dcBossAlive)} (must be boolean)`);
  } else if (dcBossAlive === true && ownBossEncountered === false) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossAlive=true contradicts gameplay.bossEncountered=false`);
  }
  if (dcBossAlive === true && validActiveCount && dcActiveCount < 1) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.activeAsherCount=${dcActiveCount} (must be >= 1 when bossAlive=true)`);
  }

  const hasOwnDcBossName = hasOwnField(ownDeathCtx, 'bossDisplayName');
  const dcBossName = readOwnField(ownDeathCtx, 'bossDisplayName');
  if (!hasOwnDcBossName) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossDisplayName is missing`);
  } else if (dcBossAlive === false) {
    if (dcBossName !== null) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.bossDisplayName=${formatSafeValue(dcBossName)} (must be null when bossAlive=false)`);
    }
  } else if (dcBossAlive === true) {
    if (!isValidExactTrimmedNonEmptyString(dcBossName)) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.bossDisplayName=${formatSafeValue(dcBossName)} (must be non-empty trimmed string when bossAlive=true)`);
    }
  } else if (dcBossName !== null && !isValidExactTrimmedNonEmptyString(dcBossName)) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossDisplayName=${formatSafeValue(dcBossName)} (must be null or non-empty trimmed string)`);
  }

  const dcBossForm = readOwnField(ownDeathCtx, 'bossFormIndex');
  if (!isValidSafeNonNegativeInt(dcBossForm)) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossFormIndex=${formatSafeValue(dcBossForm)} (must be non-negative safe integer)`);
  } else if (dcBossAlive === false && dcBossForm !== 0) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossFormIndex=${dcBossForm} (must be 0 when bossAlive=false)`);
  } else if (dcBossAlive === true && dcBossForm < 1) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossFormIndex=${dcBossForm} (must be >= 1 when bossAlive=true)`);
  }

  const hasOwnDcBossHp = hasOwnField(ownDeathCtx, 'bossHpRatio');
  const dcBossHp = readOwnField(ownDeathCtx, 'bossHpRatio');
  if (!hasOwnDcBossHp) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossHpRatio is missing`);
  } else if (dcBossAlive === false) {
    if (dcBossHp !== null) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.bossHpRatio=${formatSafeValue(dcBossHp)} (must be null when bossAlive=false)`);
    }
  } else if (dcBossAlive === true) {
    if (
      typeof dcBossHp !== 'number' ||
      !Number.isFinite(dcBossHp) ||
      dcBossHp <= 0 ||
      dcBossHp > 1
    ) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.bossHpRatio=${formatSafeValue(dcBossHp)} (must be finite number in (0, 1] when bossAlive=true)`);
    }
  } else if (
    dcBossHp !== null &&
    (typeof dcBossHp !== 'number' || !Number.isFinite(dcBossHp) || dcBossHp < 0 || dcBossHp > 1)
  ) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.bossHpRatio=${formatSafeValue(dcBossHp)} (must be null or finite number in [0, 1])`);
  }

  if (dcBossAlive === true && isSafePlainArray(ownBossEncounters) && validFinalTide && ownBossEncountered !== false) {
    const undefeatedAtFinalTide = validEncounters.filter(
      (e) => e.tide === ownFinalTide && e.defeated === false,
    );
    if (undefeatedAtFinalTide.length === 0) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.bossAlive=true requires an undefeated gameplay.bossEncounters entry at finalTide=${ownFinalTide}`);
    } else {
      const matchedEnc = isValidExactTrimmedNonEmptyString(dcBossName)
        ? undefeatedAtFinalTide.find((e) => e.displayName === dcBossName) ?? null
        : undefeatedAtFinalTide.length === 1
          ? undefeatedAtFinalTide[0]!
          : null;
      if (isValidExactTrimmedNonEmptyString(dcBossName) && matchedEnc === null) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.bossDisplayName=${formatSafeValue(dcBossName)} does not match any undefeated gameplay.bossEncounters entry at finalTide=${ownFinalTide}`);
      }
      if (matchedEnc !== null) {
        if (
          isValidSafeNonNegativeInt(dcBossForm) &&
          dcBossForm >= 1 &&
          dcBossForm > matchedEnc.maxFormSeen
        ) {
          safeAppendArray(issues, `${label}: gameplay.deathContext.bossFormIndex=${dcBossForm} exceeds gameplay.bossEncounters[tide=${ownFinalTide}].maxFormSeen=${matchedEnc.maxFormSeen}`);
        }
        if (
          matchedEnc.minHpRatio !== null &&
          typeof dcBossHp === 'number' &&
          Number.isFinite(dcBossHp) &&
          dcBossHp > 0 &&
          dcBossHp <= 1 &&
          dcBossHp + 1e-4 < matchedEnc.minHpRatio
        ) {
          safeAppendArray(issues, `${label}: gameplay.deathContext.bossHpRatio=${dcBossHp} is below gameplay.bossEncounters[tide=${ownFinalTide}].minHpRatio=${matchedEnc.minHpRatio} (tol=1e-4)`);
        }
      }
    }
  } else if (
    ownOutcome === 'defeat' &&
    dcBossAlive === false &&
    isSafePlainArray(ownBossEncounters) &&
    validFinalTide
  ) {
    const undefeatedAtFinalTide = validEncounters.filter(
      (e) => e.tide === ownFinalTide && e.defeated === false,
    );
    if (undefeatedAtFinalTide.length > 0) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.bossAlive=false contradicts undefeated gameplay.bossEncounters entry ("${undefeatedAtFinalTide[0]!.displayName}") at finalTide=${ownFinalTide}`);
    }
  }

  const dcActiveByKind = readOwnField(ownDeathCtx, 'activeByKind');
  let validSumActiveByKind: number | null = null;
  if (!isStrictPlainObject(dcActiveByKind)) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.activeByKind must be a plain object (got ${formatSafeValue(dcActiveByKind)})`);
  } else {
    const kindKeys = Object.keys(dcActiveByKind);
    let sumByKind = 0;
    let allKindsValid = true;
    const maxKindErrs = 8;
    let badKinds = 0;
    for (let ki = 0; ki < kindKeys.length; ki += 1) {
      const k = kindKeys[ki]!;
      const count: unknown = dcActiveByKind[k];
      if (!isValidExactTrimmedNonEmptyString(k)) {
        if (badKinds < maxKindErrs) {
          safeAppendArray(issues, `${label}: gameplay.deathContext.activeByKind has invalid key ${formatSafeValue(k)} (must be non-empty trimmed string)`);
          badKinds += 1;
        }
        allKindsValid = false;
        continue;
      }
      if (!isValidSafeNonNegativeInt(count)) {
        if (badKinds < maxKindErrs) {
          safeAppendArray(issues, `${label}: gameplay.deathContext.activeByKind.${k}=${formatSafeValue(count)} (must be non-negative safe integer)`);
          badKinds += 1;
        }
        allKindsValid = false;
        continue;
      }
      sumByKind += count;
    }
    if (allKindsValid) {
      if (!Number.isSafeInteger(sumByKind)) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.activeByKind sum=${sumByKind} exceeds safe integer range`);
      } else {
        validSumActiveByKind = sumByKind;
        if (validActiveCount && sumByKind > dcActiveCount) {
          safeAppendArray(issues, `${label}: gameplay.deathContext.activeByKind sum=${sumByKind} exceeds activeAsherCount=${dcActiveCount}`);
        }
        if (dcBossAlive === true && sumByKind < 1) {
          safeAppendArray(issues, `${label}: gameplay.deathContext.activeByKind sum=${sumByKind} (must be >= 1 when bossAlive=true)`);
        }
      }
    }

    // [R100-4] Unconditionally cross-check activeByKind keys against gameplay.seenAshlingKinds whenever kindKeys.length > 0
    const ownSeenAshlings = readOwnField(g, 'seenAshlingKinds');
    if (requireSeenAshlingKinds && kindKeys.length > 0) {
      if (!isStrictPlainObject(ownSeenAshlings)) {
        safeAppendArray(issues, `${label}: gameplay.seenAshlingKinds must be a plain object when deathContext.activeByKind is non-empty (got ${formatSafeValue(ownSeenAshlings)})`);
      } else {
        let badSeenCount = 0;
        for (let ki = 0; ki < kindKeys.length && badSeenCount < maxKindErrs; ki += 1) {
          const k = kindKeys[ki]!;
          const activeVal: unknown = dcActiveByKind[k];
          if (!isValidExactTrimmedNonEmptyString(k) || !isValidSafeNonNegativeInt(activeVal)) {
            continue;
          }
          const hasSeen = Object.prototype.hasOwnProperty.call(ownSeenAshlings, k);
          const seenVal: unknown = hasSeen ? ownSeenAshlings[k] : undefined;
          if (
            !hasSeen ||
            !isValidSafeNonNegativeInt(seenVal) ||
            (activeVal > 0 && seenVal < activeVal)
          ) {
            safeAppendArray(issues, `${label}: gameplay.deathContext.activeByKind.${k}=${activeVal} is not backed by gameplay.seenAshlingKinds.${k}=${hasSeen ? formatSafeValue(seenVal) : '<missing>'}`);
            badSeenCount += 1;
          }
        }
      }
    }
  }

  const dcTop5 = readOwnField(ownDeathCtx, 'nearDefenseLineTop5');
  if (!isSafePlainArray(dcTop5)) {
    safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5 must be an array (got ${formatSafeValue(dcTop5)})`);
  } else {
    if (dcTop5.length > 5) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5.length=${dcTop5.length} exceeds max 5`);
    }
    const scanLen = Math.min(dcTop5.length, 8);
    let liveTop5Count = 0;
    let allTop5Valid = dcTop5.length <= 5;
    const top5CountByKind = new Map<string, number>();
    for (let ti = 0; ti < scanLen; ti += 1) {
      if (!Object.prototype.hasOwnProperty.call(dcTop5, ti)) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5[${ti}] is a sparse hole`);
        allTop5Valid = false;
        continue;
      }
      const item: unknown = dcTop5[ti];
      if (!isStrictPlainObject(item)) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5[${ti}] must be a plain object (got ${formatSafeValue(item)})`);
        allTop5Valid = false;
        continue;
      }
      const itemKind = readOwnField(item, 'kind');
      if (!isValidExactTrimmedNonEmptyString(itemKind)) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5[${ti}].kind=${formatSafeValue(itemKind)} (must be non-empty trimmed string)`);
        allTop5Valid = false;
      } else {
        top5CountByKind.set(itemKind, (top5CountByKind.get(itemKind) ?? 0) + 1);
      }
      const itemSimX = readOwnField(item, 'simX');
      if (typeof itemSimX !== 'number' || !Number.isFinite(itemSimX)) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5[${ti}].simX=${formatSafeValue(itemSimX)} (must be finite number)`);
        allTop5Valid = false;
      }
      const itemSimY = readOwnField(item, 'simY');
      if (typeof itemSimY !== 'number' || !Number.isFinite(itemSimY)) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5[${ti}].simY=${formatSafeValue(itemSimY)} (must be finite number)`);
        allTop5Valid = false;
      }
      const itemHp = readOwnField(item, 'hp');
      if (typeof itemHp !== 'number' || !Number.isFinite(itemHp) || itemHp < 0) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5[${ti}].hp=${formatSafeValue(itemHp)} (must be finite number >= 0)`);
        allTop5Valid = false;
      } else if (itemHp > 0) {
        liveTop5Count += 1;
      }
      const itemShield = readOwnField(item, 'shield');
      if (typeof itemShield !== 'number' || !Number.isFinite(itemShield) || itemShield < 0) {
        safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5[${ti}].shield=${formatSafeValue(itemShield)} (must be finite number >= 0)`);
        allTop5Valid = false;
      }
    }
    if (allTop5Valid && validActiveCount && liveTop5Count > dcActiveCount) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5 has ${liveTop5Count} live entries exceeding activeAsherCount=${dcActiveCount}`);
    } else if (allTop5Valid && validSumActiveByKind !== null && liveTop5Count > validSumActiveByKind) {
      safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5 has ${liveTop5Count} live entries exceeding activeByKind sum=${validSumActiveByKind}`);
    }
    if (allTop5Valid && isStrictPlainObject(dcActiveByKind)) {
      for (const [kind, top5Count] of top5CountByKind.entries()) {
        const hasActiveKind = Object.prototype.hasOwnProperty.call(dcActiveByKind, kind);
        const activeForKind: unknown = hasActiveKind ? dcActiveByKind[kind] : undefined;
        if (
          !hasActiveKind ||
          (isValidSafeNonNegativeInt(activeForKind) && top5Count > activeForKind)
        ) {
          safeAppendArray(issues, `${label}: gameplay.deathContext.nearDefenseLineTop5 has ${top5Count} "${kind}" entr${top5Count === 1 ? 'y' : 'ies'} exceeding activeByKind.${kind}=${hasActiveKind ? formatSafeValue(activeForKind) : '<missing>'}`);
        }
      }
    }
  }

  return issues;
}

interface DifficultyGateTimelineSummary {
  readonly timelineIsArray: boolean;
  readonly hpByTide: Record<string, number | null>;
  readonly hpLostThroughTide9: number;
  readonly hpLostThroughTide10: number;
  readonly roundedLossThroughT9: number | null;
  readonly roundedLossThroughT10: number | null;
  readonly sawAnyTideUpTo9: boolean;
  readonly sawAnyTideUpTo10: boolean;
  readonly hasAnyDamageThroughT9: boolean;
  readonly hasAnyDamageThroughT10: boolean;
  readonly missingTidesT1ToT9: readonly number[];
  readonly missingTidesT1ToT10: readonly number[];
}

function resolveDifficultyGateEffectiveStartTide(gameplay: unknown): number | null {
  const isValidJumpStart = (v: unknown): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 2 && v <= 20;
  const ownStartTide = readOwnField(gameplay, 'startTide');
  if (isValidJumpStart(ownStartTide)) {
    return ownStartTide;
  }
  const ownRequestedStartTide = readOwnField(gameplay, 'requestedStartTide');
  if (isValidJumpStart(ownRequestedStartTide)) {
    return ownRequestedStartTide;
  }
  return null;
}

function summarizeDifficultyGateTimeline(rawTimeline: unknown): DifficultyGateTimelineSummary {
  const posFinite = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

  const hpByTide: Record<string, number | null> = {};
  const lossByTide = new Map<number, { effectiveLoss: number; sawDrop: boolean }>();
  const validEvidenceTides = new Set<number>();
  const corruptedTides = new Set<number>();
  const timelineIsArray = isSafePlainArray(rawTimeline);
  const timeline = timelineIsArray ? rawTimeline : [];

  for (let i = 0; i < timeline.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(timeline, i)) {
      continue;
    }
    const entry = timeline[i];
    if (!isStrictPlainObject(entry)) {
      continue;
    }
    const rawTide = readOwnField(entry, 'tide');
    if (
      typeof rawTide !== 'number' ||
      !Number.isSafeInteger(rawTide) ||
      rawTide < 1 ||
      rawTide > MAX_ENDLESS_TIDE_CAP
    ) {
      continue;
    }
    const rawHpStart = readOwnField(entry, 'hpStart');
    const rawHpEnd = readOwnField(entry, 'hpEnd');
    const rawHpLost = readOwnField(entry, 'hpLost');
    hpByTide[String(rawTide)] =
      typeof rawHpEnd === 'number' && Number.isFinite(rawHpEnd) ? rawHpEnd : null;

    const validHpStart =
      typeof rawHpStart === 'number' && Number.isFinite(rawHpStart) && rawHpStart >= 0;
    const validHpEnd =
      typeof rawHpEnd === 'number' && Number.isFinite(rawHpEnd) && rawHpEnd >= 0;
    const validHpLost =
      typeof rawHpLost === 'number' && Number.isFinite(rawHpLost) && rawHpLost >= 0;
    const validHpPair = validHpStart && validHpEnd;

    if (validHpPair && validHpLost) {
      validEvidenceTides.add(rawTide);
    } else {
      corruptedTides.add(rawTide);
    }

    const dropLoss = validHpPair ? posFinite(rawHpStart - rawHpEnd) : 0;
    const effectiveLoss = Math.max(posFinite(rawHpLost), dropLoss);
    const entrySawDrop = validHpPair && rawHpEnd < rawHpStart;
    const prev = lossByTide.get(rawTide);
    if (prev === undefined) {
      lossByTide.set(rawTide, { effectiveLoss, sawDrop: entrySawDrop });
    } else {
      lossByTide.set(rawTide, {
        effectiveLoss: Math.max(prev.effectiveLoss, effectiveLoss),
        sawDrop: prev.sawDrop || entrySawDrop,
      });
    }
  }

  let hpLostThroughTide9 = 0;
  let hpLostThroughTide10 = 0;
  let sawAnyTideUpTo9 = false;
  let sawAnyTideUpTo10 = false;
  let sawDropOnAnyTideUpTo9 = false;
  let sawDropOnAnyTideUpTo10 = false;
  for (const [tide, rec] of lossByTide.entries()) {
    if (tide >= 1 && tide <= 9) {
      sawAnyTideUpTo9 = true;
      hpLostThroughTide9 += rec.effectiveLoss;
      if (rec.sawDrop) {
        sawDropOnAnyTideUpTo9 = true;
      }
    }
    if (tide >= 1 && tide <= 10) {
      sawAnyTideUpTo10 = true;
      hpLostThroughTide10 += rec.effectiveLoss;
      if (rec.sawDrop) {
        sawDropOnAnyTideUpTo10 = true;
      }
    }
  }

  const missingTidesT1ToT9: number[] = [];
  const missingTidesT1ToT10: number[] = [];
  for (let t = 1; t <= 10; t += 1) {
    const hasCompleteEvidence =
      timelineIsArray && validEvidenceTides.has(t) && !corruptedTides.has(t);
    if (!hasCompleteEvidence) {
      if (t <= 9) {
        safeAppendArray(missingTidesT1ToT9, t);
      }
      safeAppendArray(missingTidesT1ToT10, t);
    }
  }

  return {
    timelineIsArray,
    hpByTide,
    hpLostThroughTide9,
    hpLostThroughTide10,
    roundedLossThroughT9: sawAnyTideUpTo9 ? roundMetric(hpLostThroughTide9, 2) : null,
    roundedLossThroughT10: sawAnyTideUpTo10 ? roundMetric(hpLostThroughTide10, 2) : null,
    sawAnyTideUpTo9,
    sawAnyTideUpTo10,
    hasAnyDamageThroughT9: hpLostThroughTide9 > 0 || sawDropOnAnyTideUpTo9,
    hasAnyDamageThroughT10: hpLostThroughTide10 > 0 || sawDropOnAnyTideUpTo10,
    missingTidesT1ToT9,
    missingTidesT1ToT10,
  };
}

/**
 * [R86-4] Validates `report.difficultyGate` schema, internal consistency, and recomputed truth
 * against `evaluateDifficultyGate(gameplay, mode)` so forged `passed: true`, `evaluated: false`,
 * or tampered T1-T10 `hpLost`/`hpByTide` values fail closed.
 */
export function validateDifficultyGateIntegrity(
  r: PlaytestRunReport,
  label: string,
): string[] {
  const invalidReportMsg = describeInvalidReportSections(r, label, ['gameplay']);
  if (invalidReportMsg !== null) {
    return [invalidReportMsg];
  }
  const issues: string[] = [];
  if (!hasOwnField(r, 'difficultyGate')) {
    safeAppendArray(issues, `${label}: difficultyGate is missing`);
    return issues;
  }
  const ownDg = readOwnField(r, 'difficultyGate');
  if (!isStrictPlainObject(ownDg)) {
    safeAppendArray(issues, `${label}: difficultyGate must be a plain object (got ${formatSafeValue(ownDg)})`);
    return issues;
  }

  const dgEvaluated = readOwnField(ownDg, 'evaluated');
  const validEvaluated = typeof dgEvaluated === 'boolean';
  if (!validEvaluated) {
    safeAppendArray(issues, `${label}: difficultyGate.evaluated=${formatSafeValue(dgEvaluated)} (must be boolean)`);
  }
  const dgPassed = readOwnField(ownDg, 'passed');
  const validPassed = typeof dgPassed === 'boolean';
  if (!validPassed) {
    safeAppendArray(issues, `${label}: difficultyGate.passed=${formatSafeValue(dgPassed)} (must be boolean)`);
  }

  const dgAlarms = readOwnField(ownDg, 'alarms');
  const alarmCodes: string[] = [];
  let validAlarms = isSafePlainArray(dgAlarms);
  if (!isSafePlainArray(dgAlarms)) {
    safeAppendArray(issues, `${label}: difficultyGate.alarms must be an array (got ${formatSafeValue(dgAlarms)})`);
  } else {
    for (let ai = 0; ai < dgAlarms.length; ai += 1) {
      if (!Object.prototype.hasOwnProperty.call(dgAlarms, ai)) {
        safeAppendArray(issues, `${label}: difficultyGate.alarms[${ai}] is a sparse hole`);
        validAlarms = false;
        break;
      }
      const entry: unknown = dgAlarms[ai];
      if (!isStrictPlainObject(entry)) {
        safeAppendArray(issues, `${label}: difficultyGate.alarms[${ai}] must be a plain object (got ${formatSafeValue(entry)})`);
        validAlarms = false;
        break;
      }
      const code = readOwnField(entry, 'code');
      const notify = readOwnField(entry, 'notify');
      const message = readOwnField(entry, 'message');
      if (typeof code !== 'string' || !VALID_DIFFICULTY_GATE_ALARM_CODES.has(code)) {
        safeAppendArray(issues, `${label}: difficultyGate.alarms[${ai}].code=${formatSafeValue(code)} (must be valid DifficultyGateAlarmCode)`);
        validAlarms = false;
      } else {
        safeAppendArray(alarmCodes, code);
      }
      if (notify !== '@tide-sys') {
        safeAppendArray(issues, `${label}: difficultyGate.alarms[${ai}].notify=${formatSafeValue(notify)} (must be "@tide-sys")`);
        validAlarms = false;
      }
      if (!isValidExactTrimmedNonEmptyString(message)) {
        safeAppendArray(issues, `${label}: difficultyGate.alarms[${ai}].message=${formatSafeValue(message)} (must be non-empty trimmed string)`);
        validAlarms = false;
      }
    }
  }

  const isNullOrNonNegFinite = (v: unknown): v is number | null =>
    v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

  const hasOwnHp9 = hasOwnField(ownDg, 'hpLostThroughTide9');
  const dgHp9 = readOwnField(ownDg, 'hpLostThroughTide9');
  const validHp9 = hasOwnHp9 && isNullOrNonNegFinite(dgHp9);
  if (!validHp9) {
    safeAppendArray(issues, `${label}: difficultyGate.hpLostThroughTide9=${hasOwnHp9 ? formatSafeValue(dgHp9) : '<missing>'} (must be null or finite number >= 0)`);
  }
  const hasOwnHp10 = hasOwnField(ownDg, 'hpLostThroughTide10');
  const dgHp10 = readOwnField(ownDg, 'hpLostThroughTide10');
  const validHp10 = hasOwnHp10 && isNullOrNonNegFinite(dgHp10);
  if (!validHp10) {
    safeAppendArray(issues, `${label}: difficultyGate.hpLostThroughTide10=${hasOwnHp10 ? formatSafeValue(dgHp10) : '<missing>'} (must be null or finite number >= 0)`);
  }

  const dgHpByTide = readOwnField(ownDg, 'hpByTide');
  let validHpByTide = isStrictPlainObject(dgHpByTide);
  if (!isStrictPlainObject(dgHpByTide)) {
    safeAppendArray(issues, `${label}: difficultyGate.hpByTide must be a plain object (got ${formatSafeValue(dgHpByTide)})`);
  } else {
    const keys = Object.keys(dgHpByTide);
    for (let ki = 0; ki < keys.length; ki += 1) {
      const k = keys[ki]!;
      if (!/^[1-9]\d*$/.test(k)) {
        safeAppendArray(issues, `${label}: difficultyGate.hpByTide key "${k}" is invalid (must be canonical positive-integer string)`);
        validHpByTide = false;
        break;
      }
      const v: unknown = dgHpByTide[k];
      if (!isNullOrNonNegFinite(v)) {
        safeAppendArray(issues, `${label}: difficultyGate.hpByTide[${k}]=${formatSafeValue(v)} (must be null or finite number >= 0)`);
        validHpByTide = false;
        break;
      }
    }
  }

  if (validPassed && validAlarms && dgPassed !== (alarmCodes.length === 0)) {
    safeAppendArray(issues, `${label}: difficultyGate.passed=${String(dgPassed)} contradicts alarms.length=${alarmCodes.length}`);
  }
  if (validEvaluated && dgEvaluated === false && validPassed && dgPassed !== true) {
    safeAppendArray(issues, `${label}: difficultyGate.passed=false is invalid when evaluated=false`);
  }
  if (validEvaluated && dgEvaluated === false && validAlarms && alarmCodes.length > 0) {
    safeAppendArray(issues, `${label}: difficultyGate.alarms.length=${alarmCodes.length} must be 0 when evaluated=false`);
  }

  // Validate gameplay.warmupFrames (and warmupFrames <= renderedFrames when renderedFrames is valid)
  // before/in addition to recomputing difficultyGate so standalone callers fail closed on all invalid warmup states.
  const ownMode = readOwnField(r, 'mode');
  const g = readOwnField(r, 'gameplay');
  const hasOwnWarmupFrames = hasOwnField(g, 'warmupFrames');
  const ownWarmupFrames = readOwnField(g, 'warmupFrames');
  const validWarmupFrames = hasOwnWarmupFrames && isValidSafeNonNegativeInt(ownWarmupFrames);
  if (!validWarmupFrames) {
    if (hasOwnWarmupFrames && isValidNonNegativeInt(ownWarmupFrames)) {
      safeAppendArray(issues, `${label}: gameplay.warmupFrames=${ownWarmupFrames} exceeds safe integer range`);
    } else {
      safeAppendArray(issues, `${label}: gameplay.warmupFrames=${hasOwnWarmupFrames ? formatSafeValue(ownWarmupFrames) : '<missing>'} (must be non-negative safe integer)`);
    }
  } else {
    const ownRenderedFrames = readOwnField(g, 'renderedFrames');
    if (isValidSafeNonNegativeInt(ownRenderedFrames) && ownWarmupFrames > ownRenderedFrames) {
      safeAppendArray(issues, `${label}: gameplay.warmupFrames=${ownWarmupFrames} exceeds gameplay.renderedFrames=${ownRenderedFrames}`);
    }
  }

  // Recompute authoritative difficultyGate from gameplay + mode when core inputs are structurally valid
  const ownPolicy = readOwnField(g, 'policy');
  const ownOutcome = readOwnField(g, 'outcome');
  const ownFinalTide = readOwnField(g, 'finalTide');
  const ownTimeline = readOwnField(g, 'tideTimeline');
  if (!isSafePlainArray(ownTimeline)) {
    safeAppendArray(issues, `${label}: gameplay.tideTimeline must be an array (got ${formatSafeValue(ownTimeline)})`);
  }
  const dgEffectiveStartTide = resolveDifficultyGateEffectiveStartTide(g);
  const dgHasWarmupTruncation = validWarmupFrames && ownWarmupFrames > 0;
  if (
    ownMode === 'normal' &&
    ownPolicy === 'dumb' &&
    dgEffectiveStartTide === null &&
    !dgHasWarmupTruncation &&
    isValidSafeNonNegativeInt(ownFinalTide) &&
    ownFinalTide >= 10 &&
    validEvaluated &&
    dgEvaluated === true &&
    validPassed &&
    dgPassed === true
  ) {
    const tlSummary = summarizeDifficultyGateTimeline(ownTimeline);
    if (tlSummary.missingTidesT1ToT10.length > 0) {
      safeAppendArray(issues, `${label}: difficultyGate.passed=true is invalid for dumb normal T${ownFinalTide} run missing required tideTimeline evidence for T1..T10 (missing: ${tlSummary.missingTidesT1ToT10.map((t) => `T${t}`).join(',')})`);
    }
  }

  const canRecompute =
    (ownMode === 'normal' || ownMode === 'stress') &&
    (ownPolicy === 'tactical' || ownPolicy === 'dumb') &&
    (ownOutcome === 'victory' ||
      ownOutcome === 'defeat' ||
      ownOutcome === 'timeout' ||
      ownOutcome === 'stress_complete') &&
    isValidSafeNonNegativeInt(ownFinalTide) &&
    ownFinalTide >= 1 &&
    isSafePlainArray(ownTimeline);

  if (canRecompute) {
    const expected = evaluateDifficultyGate(r.gameplay, ownMode);
    if (validEvaluated && dgEvaluated !== expected.evaluated) {
      safeAppendArray(issues, `${label}: difficultyGate.evaluated=${String(dgEvaluated)} mismatches recomputed ${String(expected.evaluated)}`);
    }
    if (validPassed && dgPassed !== expected.passed) {
      safeAppendArray(issues, `${label}: difficultyGate.passed=${String(dgPassed)} mismatches recomputed ${String(expected.passed)} (expected alarms=[${expected.alarms.map((a) => a.code).join(', ')}])`);
    }
    if (validAlarms) {
      const expectedCodes = expected.alarms.map((a) => a.code);
      const alarmsMatch =
        alarmCodes.length === expectedCodes.length &&
        alarmCodes.every((c, idx) => c === expectedCodes[idx]);
      if (!alarmsMatch) {
        safeAppendArray(issues, `${label}: difficultyGate.alarms=[${alarmCodes.join(', ')}] mismatches recomputed [${expectedCodes.join(', ')}]`);
      }
    }
    const DG_HP_TOL = 0.02;
    const nullableHpMatch = (actual: number | null, exp: number | null): boolean =>
      actual === null && exp === null
        ? true
        : actual !== null && exp !== null && roundMetric(Math.abs(actual - exp), 6) <= DG_HP_TOL;
    if (validHp9 && !nullableHpMatch(dgHp9, expected.hpLostThroughTide9)) {
      safeAppendArray(issues, `${label}: difficultyGate.hpLostThroughTide9=${formatSafeValue(dgHp9)} mismatches recomputed ${formatSafeValue(expected.hpLostThroughTide9)}`);
    }
    if (validHp10 && !nullableHpMatch(dgHp10, expected.hpLostThroughTide10)) {
      safeAppendArray(issues, `${label}: difficultyGate.hpLostThroughTide10=${formatSafeValue(dgHp10)} mismatches recomputed ${formatSafeValue(expected.hpLostThroughTide10)}`);
    }
    if (validHpByTide && isStrictPlainObject(dgHpByTide)) {
      const actualKeys = Object.keys(dgHpByTide).sort((a, b) => Number(a) - Number(b));
      const expectedKeys = Object.keys(expected.hpByTide).sort((a, b) => Number(a) - Number(b));
      if (
        actualKeys.length !== expectedKeys.length ||
        actualKeys.some((k, idx) => k !== expectedKeys[idx])
      ) {
        safeAppendArray(issues, `${label}: difficultyGate.hpByTide keys [${actualKeys.join(',')}] mismatch recomputed [${expectedKeys.join(',')}]`);
      } else {
        for (let ki = 0; ki < expectedKeys.length; ki += 1) {
          const k = expectedKeys[ki]!;
          const actualVal = dgHpByTide[k] as number | null;
          const expVal = expected.hpByTide[k] ?? null;
          if (!nullableHpMatch(actualVal, expVal)) {
            safeAppendArray(issues, `${label}: difficultyGate.hpByTide[${k}]=${formatSafeValue(actualVal)} mismatches recomputed ${formatSafeValue(expVal)}`);
            break;
          }
        }
      }
    }
  }

  return issues;
}

/**
 * [R50-4 / R51-8 / R52-4 / R52-10] Shared single-run mode, `noHitstop`, `ticksPerFrame`,
 * `policy` triple-sync, `warmupFrames` sync, outcome, terminal `combatFrames > 0`,
 * `stressTargetCount`, `screenshotsEnabled === false` leak guards, core perf/perfByTide/GC
 * delta integrity, and environment renderer/flags/viewport/dirty provenance invariants
 * enforced by BOTH `validateRunReport` and `validateRunProvenance`.
 */
function collectZeroCombatNormalTimeoutIssues(
  r: PlaytestRunReport,
  label: string,
): string[] {
  if (readOwnField(r, 'mode') !== 'normal') {
    return [];
  }
  const g = readOwnField(r, 'gameplay');
  if (readOwnField(g, 'outcome') !== 'timeout') {
    return [];
  }
  const p = readOwnField(r, 'performance');
  const issues: string[] = [];
  const ownCombatFrames = readOwnField(g, 'combatFrames');
  const hasPositiveCombatFrames =
    typeof ownCombatFrames === 'number' &&
    Number.isSafeInteger(ownCombatFrames) &&
    ownCombatFrames > 0;
  if (!hasPositiveCombatFrames) {
    safeAppendArray(issues, `${label}: gameplay.combatFrames=${formatSafeValue(ownCombatFrames)} (normal-mode timeout requires observed combatFrames > 0)`);
  }
  const ownFinalTick = readOwnField(g, 'finalTick');
  const hasPositiveFinalTick =
    typeof ownFinalTick === 'number' &&
    Number.isSafeInteger(ownFinalTick) &&
    ownFinalTick > 0;
  if (!hasPositiveFinalTick) {
    safeAppendArray(issues, `${label}: gameplay.finalTick=${formatSafeValue(ownFinalTick)} (normal-mode timeout requires observed finalTick > 0)`);
  }
  const cfw = readOwnField(p, 'combatFrameWorkMs');
  const ownCfwCount = readOwnField(cfw, 'count');
  const hasPositiveCfwCount =
    typeof ownCfwCount === 'number' &&
    Number.isSafeInteger(ownCfwCount) &&
    ownCfwCount > 0;
  if (!hasPositiveCfwCount) {
    safeAppendArray(issues, `${label}: performance.combatFrameWorkMs.count=${formatSafeValue(ownCfwCount)} (normal-mode timeout requires observed combatFrameWorkMs.count > 0)`);
  }
  return issues;
}

export function validateCoreSingleRunProvenance(
  r: PlaytestRunReport,
  label: string,
  options?: {
    readonly allowNormalTimeout?: boolean;
    readonly requireObservedCombatOnTimeout?: boolean;
    readonly verboseTimeoutMessage?: boolean;
    readonly allowDirty?: boolean;
    readonly enforcePerfByTideSum?: boolean;
  },
): string[] {
  const invalidReportMsg = describeInvalidReportSections(r, label);
  if (invalidReportMsg !== null) {
    return [invalidReportMsg];
  }
  const issues: string[] = [];
  const addIssue = (msg: string): void => {
    safeAppendArray(issues, msg);
  };
  const optAllowNormalTimeout = readOwnField(options, 'allowNormalTimeout') === true;
  const optVerboseTimeoutMessage = readOwnField(options, 'verboseTimeoutMessage') === true;
  const optAllowDirty = readOwnField(options, 'allowDirty') === true;
  const optEnforcePerfByTideSum = readOwnField(options, 'enforcePerfByTideSum') !== false;
  const g = readOwnField(r, 'gameplay');
  const p = readOwnField(r, 'performance');
  const env = readOwnField(r, 'environment');

  // [R63-7 / R87-5] Read all top-level and gameplay scalars via own-property lookup to prevent Object.prototype pollution bypasses
  const ownSchemaVersion = readOwnField(r, 'schemaVersion');
  if (ownSchemaVersion !== 1) {
    addIssue(`${label}: schemaVersion=${formatSafeValue(ownSchemaVersion)} (must be 1)`);
  }
  const ownTimestampIso = readOwnExactNonBlankString(r, 'timestampIso');
  if (ownTimestampIso === null) {
    addIssue(`${label}: timestampIso=${formatSafeValue(readOwnField(r, 'timestampIso'))} (must be non-empty trimmed string)`);
  }
  const ownUrl = readOwnExactNonBlankString(r, 'url');
  if (ownUrl === null) {
    addIssue(`${label}: url=${formatSafeValue(readOwnField(r, 'url'))} (must be non-empty trimmed string)`);
  }
  const ownMode = readOwnField(r, 'mode');
  const validMode = ownMode === 'normal' || ownMode === 'stress';
  if (!validMode) {
    addIssue(`${label}: mode=${formatSafeValue(ownMode)} (must be normal or stress)`);
  }
  const ownNoHitstop = readOwnField(r, 'noHitstop');
  if (typeof ownNoHitstop !== 'boolean') {
    addIssue(`${label}: noHitstop=${formatSafeValue(ownNoHitstop)} (must be boolean)`);
  } else if (ownMode === 'normal' && ownNoHitstop === true) {
    addIssue(`${label}: mode=normal cannot have noHitstop=true`);
  }
  const ownTicksPerFrame = readOwnField(r, 'ticksPerFrame');
  if (
    typeof ownTicksPerFrame !== 'number' ||
    !Number.isInteger(ownTicksPerFrame) ||
    ownTicksPerFrame < 1 ||
    ownTicksPerFrame > 3
  ) {
    addIssue(`${label}: ticksPerFrame=${formatSafeValue(ownTicksPerFrame)} (must be integer in [1, 3])`);
  }
  const ownPolicy = readOwnField(r, 'policy');
  const ownGameplayPolicy = readOwnField(g, 'policy');
  const envPolicy = readOwnField(env, 'policy');
  if (
    (ownPolicy !== 'tactical' && ownPolicy !== 'dumb') ||
    ownGameplayPolicy !== ownPolicy ||
    envPolicy !== ownPolicy
  ) {
    addIssue(`${label}: policy desync report=${formatSafeValue(ownPolicy)} gameplay=${formatSafeValue(ownGameplayPolicy)} environment=${formatSafeValue(envPolicy)}`);
  }

  const ownOutcome = readOwnField(g, 'outcome');
  const rawGameplayRenderedFrames = readOwnField(g, 'renderedFrames');
  const validGameplayRenderedFrames = isValidNonNegativeInt(rawGameplayRenderedFrames);
  const ownFinalTide = readOwnField(g, 'finalTide');
  const validFinalTide = isValidNonNegativeInt(ownFinalTide) && ownFinalTide >= 1;
  const ownFinalTick = readOwnField(g, 'finalTick');
  const validFinalTick = isValidNonNegativeInt(ownFinalTick) && Number.isSafeInteger(ownFinalTick);
  // [R78-2] Enforce environment.startTide domain [2, 20] & 3-way parity, stress-mode non-null ban,
  // and finalTide >= startTide in validateCoreSingleRunProvenance so validateRunReport,
  // validateRunProvenance, and direct callers all share identical startTide invariants.
  const envStartTideValid = isValidOwnStartTide(env, 'startTide');
  const ownEnvStartTide = readOwnField(env, 'startTide');
  if (!envStartTideValid) {
    addIssue(`${label}: environment.startTide=${formatSafeValue(ownEnvStartTide)} (must be null or integer in [2, 20])`);
  }
  const hasOwnReqStartTide = hasOwnField(g, 'requestedStartTide');
  const hasOwnStartTide = hasOwnField(g, 'startTide');
  const ownRequestedStartTide = readOwnField(g, 'requestedStartTide');
  const ownStartTide = readOwnField(g, 'startTide');
  if (envStartTideValid && (!hasOwnReqStartTide || ownRequestedStartTide !== ownEnvStartTide)) {
    addIssue(`${label}: gameplay.requestedStartTide=${formatSafeValue(ownRequestedStartTide)} (must equal environment.startTide=${formatSafeValue(ownEnvStartTide)})`);
  }
  if (!hasOwnStartTide || !hasOwnReqStartTide || ownStartTide !== ownRequestedStartTide) {
    addIssue(`${label}: gameplay.startTide=${formatSafeValue(ownStartTide)} (must equal requestedStartTide=${formatSafeValue(ownRequestedStartTide)})`);
  }
  if (
    ownMode === 'stress' &&
    ((ownEnvStartTide !== null && ownEnvStartTide !== undefined) ||
      (ownRequestedStartTide !== null && ownRequestedStartTide !== undefined) ||
      (ownStartTide !== null && ownStartTide !== undefined))
  ) {
    addIssue(`${label}: mode=stress cannot have non-null startTide (environment.startTide=${formatSafeValue(ownEnvStartTide)}, gameplay.requestedStartTide=${formatSafeValue(ownRequestedStartTide)}, gameplay.startTide=${formatSafeValue(ownStartTide)})`);
  }
  // [R81-4] runner.ts unconditionally forces environment.unlockAllCards=true whenever startTide!==null
  const ownUnlockAllCards = readOwnField(env, 'unlockAllCards');
  const anyNonNullStartTide =
    ownEnvStartTide !== null && ownEnvStartTide !== undefined
      ? ownEnvStartTide
      : ownRequestedStartTide !== null && ownRequestedStartTide !== undefined
        ? ownRequestedStartTide
        : ownStartTide !== null && ownStartTide !== undefined
          ? ownStartTide
          : null;
  if (anyNonNullStartTide !== null && ownUnlockAllCards !== true) {
    addIssue(`${label}: startTide=${formatSafeValue(anyNonNullStartTide)} requires environment.unlockAllCards=true (got ${formatSafeValue(ownUnlockAllCards)})`);
  }
  const rawEffectiveStartTide = ownStartTide ?? ownRequestedStartTide ?? null;
  const validEffectiveStartTide =
    typeof rawEffectiveStartTide === 'number' &&
    Number.isSafeInteger(rawEffectiveStartTide) &&
    rawEffectiveStartTide >= 2;
  if (validFinalTide && validEffectiveStartTide && ownFinalTide < rawEffectiveStartTide) {
    addIssue(`${label}: gameplay.finalTide=${ownFinalTide} is below effective startTide=${rawEffectiveStartTide}`);
  }
  const maxAllowedRunTide = validFinalTide ? ownFinalTide : null;

  if (ownMode === 'stress') {
    if (ownOutcome !== 'stress_complete') {
      addIssue(`${label}: gameplay.outcome=${formatSafeValue(ownOutcome)} (must be stress_complete for mode=stress)`);
    }
  } else if (ownMode === 'normal') {
    if (ownOutcome === 'timeout') {
      if (!optAllowNormalTimeout) {
        addIssue(
          optVerboseTimeoutMessage
            ? `Run timed out at frame ${formatSafeValue(rawGameplayRenderedFrames)} (tide ${formatSafeValue(ownFinalTide)}, tick ${formatSafeValue(ownFinalTick)}). Pass --allow-timeout to allow incomplete runs.`
            : `${label}: gameplay.outcome=timeout (must not be timeout)`,
        );
      } else if (readOwnField(options, 'requireObservedCombatOnTimeout') === true) {
        safeAppendAll(issues, collectZeroCombatNormalTimeoutIssues(r, label));
      }
    } else if (ownOutcome !== 'victory' && ownOutcome !== 'defeat') {
      addIssue(
        `${label}: gameplay.outcome=${formatSafeValue(ownOutcome)} (must be victory or defeat for mode=normal)`,
      );
    }
  } else if (ownOutcome === 'timeout' && !optAllowNormalTimeout) {
    addIssue(`${label}: gameplay.outcome=timeout (must not be timeout)`);
  }

  const ownCombatFrames = readOwnField(g, 'combatFrames');
  const validCombatFrames = isValidNonNegativeInt(ownCombatFrames);
  if (
    (ownOutcome === 'victory' || ownOutcome === 'defeat' || ownOutcome === 'stress_complete') &&
    validCombatFrames &&
    ownCombatFrames === 0
  ) {
    addIssue(`${label}: gameplay.combatFrames=0 (must be > 0 for outcome=${ownOutcome})`);
  }

  const ownKills = readOwnField(g, 'kills');
  const validKills = isValidNonNegativeInt(ownKills);
  if (!validKills) {
    addIssue(`${label}: gameplay.kills=${formatSafeValue(ownKills)} (must be finite non-negative integer)`);
  }
  if (!validFinalTide) {
    addIssue(`${label}: gameplay.finalTide=${formatSafeValue(ownFinalTide)} (must be finite integer >= 1)`);
  }
  if (!validFinalTick) {
    addIssue(`${label}: gameplay.finalTick=${formatSafeValue(ownFinalTick)} (must be finite non-negative safe integer)`);
  }

  const ownTurretId = readOwnExactNonBlankString(g, 'turretId');
  if (ownTurretId === null) {
    addIssue(`${label}: gameplay.turretId=${formatSafeValue(readOwnField(g, 'turretId'))} (must be non-empty trimmed string)`);
  }
  const ownStressTargetCount = readOwnField(g, 'stressTargetCount');
  if (validMode) {
    const expectedSimTurret = ownMode === 'stress' ? 'autocannon' : ownTurretId;
    const actualSimTurret = readOwnExactNonBlankString(g, 'simTurretId');
    if (
      expectedSimTurret === null ||
      actualSimTurret === null ||
      actualSimTurret !== expectedSimTurret
    ) {
      addIssue(`${label}: gameplay.simTurretId=${formatSafeValue(readOwnField(g, 'simTurretId'))} (must equal ${formatSafeValue(expectedSimTurret)} for mode=${ownMode})`);
    }
    if (ownMode === 'normal') {
      const ownSelectedTurret = readOwnExactNonBlankString(g, 'selectedTurretConfirmed');
      if (
        ownTurretId === null ||
        ownSelectedTurret === null ||
        ownSelectedTurret !== ownTurretId
      ) {
        addIssue(`${label}: gameplay.selectedTurretConfirmed=${formatSafeValue(readOwnField(g, 'selectedTurretConfirmed'))} (must equal turretId=${formatSafeValue(ownTurretId ?? readOwnField(g, 'turretId'))})`);
      }
    } else if (ownMode === 'stress') {
      const hasOwnSelected = hasOwnField(g, 'selectedTurretConfirmed');
      const rawSelected = readOwnField(g, 'selectedTurretConfirmed');
      if (
        !hasOwnSelected ||
        (rawSelected !== null && !isValidExactTrimmedNonEmptyString(rawSelected))
      ) {
        addIssue(`${label}: gameplay.selectedTurretConfirmed=${hasOwnSelected ? formatSafeValue(rawSelected) : '<missing>'} (must be null or non-empty trimmed string for mode=stress)`);
      }
    }
    if (ownMode === 'stress' && ownStressTargetCount !== 200) {
      addIssue(`${label}: gameplay.stressTargetCount=${formatSafeValue(ownStressTargetCount)} (must equal 200 for mode=stress)`);
    }
    if (
      ownMode === 'normal' &&
      ownStressTargetCount !== undefined &&
      ownStressTargetCount !== null &&
      ownStressTargetCount !== 0
    ) {
      addIssue(`${label}: gameplay.stressTargetCount=${formatSafeValue(ownStressTargetCount)} (must be 0 or null for mode=normal)`);
    }
  }

  const envScreenshotsEnabled = readOwnField(env, 'screenshotsEnabled');
  const screenshotPauseMs = readOwnField(p, 'screenshotPauseMs');
  const ownScreenshots = readOwnField(r, 'screenshots');
  if (!isSafePlainArray(ownScreenshots)) {
    addIssue(`${label}: screenshots must be an array (got ${formatSafeValue(ownScreenshots)})`);
  }
  if (typeof envScreenshotsEnabled !== 'boolean') {
    addIssue(`${label}: environment.screenshotsEnabled=${formatSafeValue(envScreenshotsEnabled)} (must be boolean)`);
  } else if (
    envScreenshotsEnabled === false &&
    (!isSafePlainArray(ownScreenshots) ||
      ownScreenshots.length > 0 ||
      typeof screenshotPauseMs !== 'number' ||
      !Number.isFinite(screenshotPauseMs) ||
      screenshotPauseMs !== 0)
  ) {
    addIssue(`${label}: screenshotsEnabled=false but found screenshots=${isSafePlainArray(ownScreenshots) ? ownScreenshots.length : formatSafeValue(ownScreenshots)}, screenshotPauseMs=${formatSafeValue(screenshotPauseMs)}`);
  } else if (
    envScreenshotsEnabled === true &&
    validGameplayRenderedFrames &&
    rawGameplayRenderedFrames > 0 &&
    isSafePlainArray(ownScreenshots) &&
    ownScreenshots.length === 0
  ) {
    // [R65-7] Real enabled runs with renderedFrames > 0 always capture at least the final screenshot
    addIssue(`${label}: environment.screenshotsEnabled=true with gameplay.renderedFrames=${rawGameplayRenderedFrames} > 0 requires screenshots.length >= 1 (got 0)`);
  }

  // [R65-7 / R68-3] Validate every screenshot record (own fields, unique non-empty key, non-empty path,
  // valid PlaytestSimPhase whitelist, shared MIN_VALID_SCREENSHOT_BYTES with safe integer check,
  // frame <= renderedFrames, tick <= finalTick, tide in [effectiveStartTide, finalTide],
  // and required "final" screenshot key when screenshotsEnabled && renderedFrames > 0)
  if (isSafePlainArray(ownScreenshots) && ownScreenshots.length > 0) {
    const seenShotKeys = new Set<string>();
    const maxShotErrorEntries = 8;
    let badShotEntryCount = 0;
    for (let si = 0; si < ownScreenshots.length; si += 1) {
      if (badShotEntryCount >= maxShotErrorEntries) {
        break;
      }
      if (!Object.prototype.hasOwnProperty.call(ownScreenshots, si)) {
        addIssue(`${label}: screenshots[${si}] is a sparse hole`);
        badShotEntryCount += 1;
        continue;
      }
      const shot: unknown = ownScreenshots[si];
      if (!isPlainObject(shot)) {
        addIssue(`${label}: screenshots[${si}] must be a plain object (got ${formatSafeValue(shot)})`);
        badShotEntryCount += 1;
        continue;
      }
      let entryBad = false;
      const shotKey = readOwnExactNonBlankString(shot, 'key');
      if (shotKey === null) {
        addIssue(`${label}: screenshots[${si}].key=${formatSafeValue(readOwnField(shot, 'key'))} (must be non-empty trimmed string)`);
        entryBad = true;
      } else if (seenShotKeys.has(shotKey)) {
        addIssue(`${label}: screenshots[${si}].key="${shotKey}" is duplicated (screenshot keys must be unique)`);
        entryBad = true;
      } else {
        seenShotKeys.add(shotKey);
      }
      const shotPath = readOwnExactNonBlankString(shot, 'path');
      if (shotPath === null) {
        addIssue(`${label}: screenshots[${si}].path=${formatSafeValue(readOwnField(shot, 'path'))} (must be non-empty trimmed string)`);
        entryBad = true;
      }
      const shotPhase = readOwnExactNonBlankString(shot, 'phase');
      if (shotPhase === null || !VALID_PLAYTEST_SIM_PHASES.has(shotPhase)) {
        addIssue(`${label}: screenshots[${si}].phase=${formatSafeValue(readOwnField(shot, 'phase'))} (must be valid PlaytestSimPhase: combat|intermission|upgrade|boss_intro|victory|defeat)`);
        entryBad = true;
      } else if (
        (ownOutcome === 'victory' && shotPhase === 'defeat') ||
        (ownOutcome === 'defeat' && shotPhase === 'victory') ||
        ((ownOutcome === 'timeout' || ownOutcome === 'stress_complete') &&
          (shotPhase === 'victory' || shotPhase === 'defeat'))
      ) {
        addIssue(`${label}: screenshots[${si}] ("${shotKey ?? `#${si}`}").phase="${shotPhase}" is incompatible with gameplay.outcome=${ownOutcome}`);
        entryBad = true;
      } else if (shotKey === 'final') {
        const expectedFinalPhase =
          ownOutcome === 'victory'
            ? 'victory'
            : ownOutcome === 'defeat'
              ? 'defeat'
              : ownOutcome === 'stress_complete'
                ? 'combat'
                : null;
        if (expectedFinalPhase !== null && shotPhase !== expectedFinalPhase) {
          addIssue(`${label}: screenshots[${si}] ("final").phase="${shotPhase}" must be "${expectedFinalPhase}" for gameplay.outcome=${ownOutcome}`);
          entryBad = true;
        }
      } else if (shotKey !== null && (shotPhase === 'victory' || shotPhase === 'defeat')) {
        addIssue(`${label}: screenshots[${si}] ("${shotKey}").phase="${shotPhase}" is a terminal phase and is only valid on key="final"`);
        entryBad = true;
      }
      const shotBytes = readOwnField(shot, 'bytes');
      if (typeof shotBytes !== 'number' || !Number.isSafeInteger(shotBytes)) {
        addIssue(`${label}: screenshots[${si}] ("${shotKey ?? `#${si}`}") has invalid bytes=${formatSafeValue(shotBytes)} (must be safe integer >= ${MIN_VALID_SCREENSHOT_BYTES}): ${shotPath ?? '<missing>'}`);
        entryBad = true;
      } else if (shotBytes < MIN_VALID_SCREENSHOT_BYTES) {
        addIssue(`${label}: screenshots[${si}] ("${shotKey ?? `#${si}`}") is undersized (${shotBytes} bytes < ${MIN_VALID_SCREENSHOT_BYTES} bytes): ${shotPath ?? '<missing>'}`);
        entryBad = true;
      }
      const shotFrame = readOwnField(shot, 'frame');
      if (typeof shotFrame !== 'number' || !Number.isSafeInteger(shotFrame) || shotFrame < 0) {
        addIssue(`${label}: screenshots[${si}].frame=${formatSafeValue(shotFrame)} (must be finite non-negative safe integer)`);
        entryBad = true;
      } else if (validGameplayRenderedFrames && shotFrame > rawGameplayRenderedFrames) {
        addIssue(`${label}: screenshots[${si}].frame=${shotFrame} exceeds gameplay.renderedFrames=${rawGameplayRenderedFrames}`);
        entryBad = true;
      } else if (
        shotKey === 'final' &&
        validGameplayRenderedFrames &&
        shotFrame !== rawGameplayRenderedFrames
      ) {
        addIssue(`${label}: screenshots[${si}] ("final").frame=${shotFrame} mismatches gameplay.renderedFrames=${rawGameplayRenderedFrames}`);
        entryBad = true;
      }
      const shotTick = readOwnField(shot, 'tick');
      if (typeof shotTick !== 'number' || !Number.isSafeInteger(shotTick) || shotTick < 0) {
        addIssue(`${label}: screenshots[${si}].tick=${formatSafeValue(shotTick)} (must be finite non-negative safe integer)`);
        entryBad = true;
      } else if (validFinalTick && shotTick > ownFinalTick) {
        addIssue(`${label}: screenshots[${si}].tick=${shotTick} exceeds gameplay.finalTick=${ownFinalTick}`);
        entryBad = true;
      } else if (shotKey === 'final' && validFinalTick && shotTick !== ownFinalTick) {
        addIssue(`${label}: screenshots[${si}] ("final").tick=${shotTick} mismatches gameplay.finalTick=${ownFinalTick}`);
        entryBad = true;
      }
      const shotTide = readOwnField(shot, 'tide');
      if (typeof shotTide !== 'number' || !Number.isSafeInteger(shotTide) || shotTide < 1) {
        addIssue(`${label}: screenshots[${si}].tide=${formatSafeValue(shotTide)} (must be positive safe integer)`);
        entryBad = true;
      } else if (maxAllowedRunTide !== null && shotTide > maxAllowedRunTide) {
        addIssue(`${label}: screenshots[${si}].tide=${shotTide} exceeds max allowed tide ${maxAllowedRunTide} (finalTide=${ownFinalTide}, startTide=${formatSafeValue(ownStartTide ?? null)})`);
        entryBad = true;
      } else if (validEffectiveStartTide && shotTide < rawEffectiveStartTide) {
        addIssue(`${label}: screenshots[${si}].tide=${shotTide} is below effective startTide=${rawEffectiveStartTide}`);
        entryBad = true;
      } else if (shotKey === 'final' && validFinalTide && shotTide !== ownFinalTide) {
        addIssue(`${label}: screenshots[${si}] ("final").tide=${shotTide} mismatches gameplay.finalTide=${ownFinalTide}`);
        entryBad = true;
      }
      if (entryBad) {
        badShotEntryCount += 1;
      }
    }
    if (
      badShotEntryCount < maxShotErrorEntries &&
      envScreenshotsEnabled === true &&
      validGameplayRenderedFrames &&
      rawGameplayRenderedFrames > 0 &&
      (ownOutcome === 'victory' ||
        ownOutcome === 'defeat' ||
        ownOutcome === 'stress_complete' ||
        ownOutcome === 'timeout') &&
      !seenShotKeys.has('final')
    ) {
      addIssue(`${label}: screenshots is missing required "final" screenshot (environment.screenshotsEnabled=true, renderedFrames=${rawGameplayRenderedFrames}, outcome=${ownOutcome})`);
    }
  }

  const rawGameplayWarmupFrames = readOwnField(g, 'warmupFrames');
  const rawPerfWarmupFrames = readOwnField(p, 'warmupFrames');
  const validGameplayWarmupFrames = isValidSafeNonNegativeInt(rawGameplayWarmupFrames);
  const validPerfWarmupFrames = isValidSafeNonNegativeInt(rawPerfWarmupFrames);
  if (
    !validGameplayWarmupFrames ||
    !validPerfWarmupFrames ||
    rawPerfWarmupFrames !== rawGameplayWarmupFrames
  ) {
    addIssue(`${label}: warmupFrames invalid or desynced gameplay=${formatSafeValue(rawGameplayWarmupFrames)} performance=${formatSafeValue(rawPerfWarmupFrames)}`);
  }
  const rawGameplayMeasuredFrames = readOwnField(g, 'measuredFrames');
  const rawPerfMeasuredFrames = readOwnField(p, 'measuredFrames');
  const validGameplayMeasuredFrames = isValidSafeNonNegativeInt(rawGameplayMeasuredFrames);
  const validPerfMeasuredFrames = isValidSafeNonNegativeInt(rawPerfMeasuredFrames);
  if (!validGameplayMeasuredFrames) {
    addIssue(`${label}: gameplay.measuredFrames=${formatSafeValue(rawGameplayMeasuredFrames)} (must be finite non-negative integer)`);
  } else if (validPerfMeasuredFrames && rawGameplayMeasuredFrames !== rawPerfMeasuredFrames) {
    addIssue(`${label}: measuredFrames desynced gameplay=${rawGameplayMeasuredFrames} performance=${rawPerfMeasuredFrames}`);
  }
  safeAppendAll(issues, validateGameplayRenderedFramesBounds(
      ownMode,
      ownOutcome,
      rawGameplayRenderedFrames,
      rawGameplayWarmupFrames,
      rawGameplayMeasuredFrames,
      label,
    ));

  const hitstopFrozen = readOwnField(p, 'hitstopFrozenFrames');
  if (ownNoHitstop === true && isValidNonNegativeInt(hitstopFrozen) && hitstopFrozen !== 0) {
    addIssue(`${label}: performance.hitstopFrozenFrames=${hitstopFrozen} (must be 0 when noHitstop=true)`);
  }

  // [R52-4e / R60-8 / R86-4] Shared environment provenance parity (git, tree hashes, dirty flags,
  // pace, policyVersion, unlockAllCards, chromeVersion, platform, webglVendor, COI/timer, renderer, viewport)
  const ownGameDirty = readOwnField(env, 'gameDirty');
  const ownQaHarnessDirty = readOwnField(env, 'qaHarnessDirty');
  if (!optAllowDirty) {
    if (ownGameDirty !== false) {
      addIssue(`${label}: environment.gameDirty=${formatSafeValue(ownGameDirty)} (must be false)`);
    }
    if (ownQaHarnessDirty !== false) {
      addIssue(`${label}: environment.qaHarnessDirty=${formatSafeValue(ownQaHarnessDirty)} (must be false)`);
    }
  } else {
    if (typeof ownGameDirty !== 'boolean') {
      addIssue(`${label}: environment.gameDirty=${formatSafeValue(ownGameDirty)} (must be boolean)`);
    }
    if (typeof ownQaHarnessDirty !== 'boolean') {
      addIssue(`${label}: environment.qaHarnessDirty=${formatSafeValue(ownQaHarnessDirty)} (must be boolean)`);
    }
  }
  const hasOwnGitCommit = hasOwnField(env, 'gitCommit');
  const ownGitCommit = readOwnField(env, 'gitCommit');
  if (
    !hasOwnGitCommit ||
    (ownGitCommit !== null && !isValidExactTrimmedNonEmptyString(ownGitCommit))
  ) {
    addIssue(`${label}: environment.gitCommit=${hasOwnGitCommit ? formatSafeValue(ownGitCommit) : '<missing>'} (must be null or non-empty trimmed string)`);
  }
  const hasOwnGitDirty = hasOwnField(env, 'gitDirty');
  const ownGitDirty = readOwnField(env, 'gitDirty');
  if (!hasOwnGitDirty || (ownGitDirty !== null && typeof ownGitDirty !== 'boolean')) {
    addIssue(`${label}: environment.gitDirty=${hasOwnGitDirty ? formatSafeValue(ownGitDirty) : '<missing>'} (must be null or boolean)`);
  } else {
    const gitDirtyCouplingErr = getGitDirtyCouplingError(
      ownGitDirty,
      ownGameDirty,
      ownQaHarnessDirty,
    );
    if (gitDirtyCouplingErr !== null) {
      addIssue(`${label}: ${gitDirtyCouplingErr}`);
    }
  }
  const ownGameTreeHash = readOwnField(env, 'gameTreeHash');
  if (typeof ownGameTreeHash !== 'string' || ownGameTreeHash.trim().length === 0) {
    addIssue(`${label}: environment.gameTreeHash is missing`);
  } else if (ownGameTreeHash !== ownGameTreeHash.trim()) {
    addIssue(`${label}: environment.gameTreeHash=${formatSafeValue(ownGameTreeHash)} (must be non-empty trimmed string)`);
  }
  const ownQaHarnessTreeHash = readOwnField(env, 'qaHarnessTreeHash');
  if (typeof ownQaHarnessTreeHash !== 'string' || ownQaHarnessTreeHash.trim().length === 0) {
    addIssue(`${label}: environment.qaHarnessTreeHash is missing`);
  } else if (ownQaHarnessTreeHash !== ownQaHarnessTreeHash.trim()) {
    addIssue(`${label}: environment.qaHarnessTreeHash=${formatSafeValue(ownQaHarnessTreeHash)} (must be non-empty trimmed string)`);
  }
  const ownPace = readOwnField(env, 'pace');
  if (!isValidChromeFramePace(ownPace)) {
    addIssue(`${label}: environment.pace=${formatSafeValue(ownPace)} (must be fast, uncapped, or vsync)`);
  }
  const ownPolicyVersion = readOwnExactNonBlankString(env, 'policyVersion');
  if (ownPolicyVersion === null) {
    addIssue(`${label}: environment.policyVersion=${formatSafeValue(readOwnField(env, 'policyVersion'))} (must be non-empty trimmed string)`);
  }
  if (typeof ownUnlockAllCards !== 'boolean') {
    addIssue(`${label}: environment.unlockAllCards=${formatSafeValue(ownUnlockAllCards)} (must be boolean)`);
  }
  if (!isValidOwnNullableNonBlankString(env, 'webglVendor')) {
    addIssue(`${label}: environment.webglVendor=${formatSafeValue(readOwnField(env, 'webglVendor'))} (must be null or non-empty trimmed string)`);
  }
  const ownChromeVersion = readOwnField(env, 'chromeVersion');
  if (typeof ownChromeVersion !== 'string' || ownChromeVersion.trim().length === 0) {
    addIssue(`${label}: environment.chromeVersion is missing`);
  } else if (ownChromeVersion !== ownChromeVersion.trim()) {
    addIssue(`${label}: environment.chromeVersion=${formatSafeValue(ownChromeVersion)} (must be non-empty trimmed string)`);
  }
  const ownPlatform = readOwnField(env, 'platform');
  if (typeof ownPlatform !== 'string' || ownPlatform.trim().length === 0) {
    addIssue(`${label}: environment.platform is missing`);
  } else if (ownPlatform !== ownPlatform.trim()) {
    addIssue(`${label}: environment.platform=${formatSafeValue(ownPlatform)} (must be non-empty trimmed string)`);
  }
  const ownCoi = readOwnField(env, 'crossOriginIsolated');
  if (typeof ownCoi !== 'boolean') {
    addIssue(`${label}: environment.crossOriginIsolated=${formatSafeValue(ownCoi)} (must be boolean)`);
  }
  const ownTimerRes = readOwnField(env, 'timerResolutionMs');
  if (!isValidTimerResolutionMs(ownCoi, ownTimerRes)) {
    addIssue(`${label}: environment.timerResolutionMs=${formatSafeValue(ownTimerRes)} invalid for crossOriginIsolated=${formatSafeValue(ownCoi)}`);
  }
  // [R78-1b] Enforce own Phaser build mode ('slim' | 'full') fail-closed across all validators
  const ownPhaserMode = readOwnField(env, 'phaserMode');
  if (!isValidPhaserBuildMode(ownPhaserMode)) {
    addIssue(`${label}: environment.phaserMode=${formatSafeValue(ownPhaserMode)} (must be slim or full)`);
  }
  // [R92-4 Part 2 / R106-5] Validate own environment.phaserSlimHash (format + phaserMode coupling) and environment.viteReusePath when present
  const phaserSlimHashMeta = readOwnPhaserSlimHash(env);
  if (!phaserSlimHashMeta.valid) {
    addIssue(`${label}: environment.phaserSlimHash=${formatSafeValue(phaserSlimHashMeta.raw)} (must be null, "missing", "full", or 16-hex /^[0-9a-f]{16}$/ when present)`);
  } else {
    const hasValidGameTreeHash =
      typeof ownGameTreeHash === 'string' &&
      ownGameTreeHash.trim().length > 0 &&
      ownGameTreeHash === ownGameTreeHash.trim();
    const slimHashCouplingErr = validatePhaserSlimHashModeCoupling(
      ownPhaserMode,
      phaserSlimHashMeta,
      hasValidGameTreeHash,
    );
    if (slimHashCouplingErr !== null) {
      addIssue(`${label}: ${slimHashCouplingErr}`);
    }
  }
  const viteReusePathMeta = readOwnViteReusePath(env);
  if (!viteReusePathMeta.valid) {
    addIssue(`${label}: environment.viteReusePath=${formatSafeValue(viteReusePathMeta.raw)} (must be "spawned", "preexisting", "live-poll", or "early-exit" when present)`);
  }
  const ownChromeFlags = readOwnField(env, 'chromeFlags') as readonly string[] | null | undefined;
  if (!hasValidChromeFlags(ownChromeFlags)) {
    addIssue(`${label}: environment.chromeFlags must be a non-empty array of trimmed strings`);
  } else {
    const paceFlagsErr = validatePaceChromeFlagsCoupling(ownPace, ownChromeFlags);
    if (paceFlagsErr !== null) {
      addIssue(`${label}: ${paceFlagsErr}`);
    }
  }
  const ownRendererType = readOwnField(env, 'rendererType');
  const ownWebglRenderer = readOwnField(env, 'webglRenderer');
  const ownWebglVendor = readOwnField(env, 'webglVendor');
  if (
    ownRendererType !== 'webgl2' &&
    ownRendererType !== 'webgl' &&
    ownRendererType !== 'canvas2d'
  ) {
    addIssue(`${label}: environment.rendererType=${formatSafeValue(ownRendererType)} (must be known renderer)`);
  } else if (ownRendererType === 'webgl2' || ownRendererType === 'webgl') {
    if (typeof ownWebglRenderer !== 'string' || ownWebglRenderer.trim().length === 0) {
      addIssue(`${label}: environment.webglRenderer is missing for ${ownRendererType}`);
    } else if (ownWebglRenderer !== ownWebglRenderer.trim()) {
      addIssue(`${label}: environment.webglRenderer=${formatSafeValue(ownWebglRenderer)} (must be non-empty trimmed string for ${ownRendererType})`);
    }
  } else if (ownRendererType === 'canvas2d') {
    if (!hasOwnField(env, 'webglRenderer') || ownWebglRenderer !== null) {
      addIssue(`${label}: environment.webglRenderer=${formatSafeValue(ownWebglRenderer)} (must be null for canvas2d)`);
    }
    if (hasOwnField(env, 'webglVendor') && ownWebglVendor !== null) {
      addIssue(`${label}: environment.webglVendor=${formatSafeValue(ownWebglVendor)} (must be null for canvas2d)`);
    }
  }
  const ownViewport = readOwnField(env, 'viewport');
  if (!hasValidViewportBacking(ownViewport)) {
    addIssue(`${label}: environment.viewport backing/textResolution must be finite positive numbers (${formatSafeValue(readOwnField(ownViewport, 'backingWidth'))}x${formatSafeValue(readOwnField(ownViewport, 'backingHeight'))}@t${formatSafeValue(readOwnField(ownViewport, 'textResolution'))})`);
  }
  const viewportWindowSizeErr = validateViewportWindowSizeCoupling(ownViewport, ownChromeFlags);
  if (viewportWindowSizeErr !== null) {
    addIssue(`${label}: ${viewportWindowSizeErr}`);
  }
  const mobileMeta = isPlainObject(ownViewport) ? readOwnViewportMobile(ownViewport) : null;
  if (mobileMeta !== null && !mobileMeta.valid) {
    addIssue(`${label}: environment.viewport.mobile=${formatSafeValue(mobileMeta.raw)} (must be boolean when present)`);
  }
  // [R87-4] Enforce boolean domain on own environment.reducedMotion when present
  const reducedMotionMeta = readOwnReducedMotion(env);
  if (!reducedMotionMeta.valid) {
    addIssue(`${label}: environment.reducedMotion=${formatSafeValue(reducedMotionMeta.raw)} (must be boolean when present)`);
  }
  // [R88-1] Enforce environment.mobileUserAgent domain coupled to viewport.mobile when present
  if (mobileMeta !== null && mobileMeta.valid) {
    const mobileUaMeta = readOwnMobileUserAgent(env, mobileMeta.value);
    if (!mobileUaMeta.valid) {
      addIssue(`${label}: environment.mobileUserAgent=${formatSafeValue(mobileUaMeta.raw)} (${mobileMeta.value ? 'must be non-empty mobile user-agent string when viewport.mobile is true' : 'must be null when viewport.mobile is false'})`);
    }
  } else if (hasOwnField(env, 'mobileUserAgent')) {
    const rawMobileUa = readOwnField(env, 'mobileUserAgent');
    if (rawMobileUa !== null && !isValidMobileUserAgentString(rawMobileUa)) {
      addIssue(`${label}: environment.mobileUserAgent=${formatSafeValue(rawMobileUa)} (must be null or non-empty mobile user-agent string)`);
    }
  }
  // [R79-8] Enforce own non-empty trimmed environment.nodeVersion and valid entity-ID arrays for appliedUpgrades/preAppliedUpgrades
  const ownNodeVersion = readOwnExactNonBlankString(env, 'nodeVersion');
  if (ownNodeVersion === null) {
    addIssue(`${label}: environment.nodeVersion=${formatSafeValue(readOwnField(env, 'nodeVersion'))} (must be non-empty trimmed string)`);
  }
  const ownAppliedUpgrades = readOwnField(g, 'appliedUpgrades');
  const badAppliedUpgradesReason = formatInvalidEntityIdListReason(ownAppliedUpgrades);
  if (badAppliedUpgradesReason !== null) {
    addIssue(`${label}: gameplay.appliedUpgrades ${badAppliedUpgradesReason}`);
  }
  const ownPreAppliedUpgrades = readOwnField(g, 'preAppliedUpgrades');
  const badPreAppliedUpgradesReason = formatInvalidEntityIdListReason(ownPreAppliedUpgrades);
  if (badPreAppliedUpgradesReason !== null) {
    addIssue(`${label}: gameplay.preAppliedUpgrades ${badPreAppliedUpgradesReason}`);
  } else if (
    ownMode === 'normal' &&
    anyNonNullStartTide === null &&
    isSafePlainArray(ownPreAppliedUpgrades) &&
    ownPreAppliedUpgrades.length > 0
  ) {
    // [R81-4] In mode=normal without jump-start (startTide=null), sim never pre-applies upgrades at boot
    // (mode=stress legitimately pre-applies 2 ballistic cards in createStressSimState).
    addIssue(`${label}: mode=normal with startTide=null cannot have non-empty gameplay.preAppliedUpgrades (got ${ownPreAppliedUpgrades.length})`);
  }

  // [R83-4] Validate gameplay.upgradesPicked records, upgradesPickedCount parity, stress ban,
  // and exact sequence parity: appliedUpgrades === [...preAppliedUpgrades, ...upgradesPicked.map(p => p.cardId)]
  const ownUpgradesPickedCountForParity = readOwnField(g, 'upgradesPickedCount');
  const validUpgradesPickedCountForParity =
    isValidNonNegativeInt(ownUpgradesPickedCountForParity) &&
    Number.isSafeInteger(ownUpgradesPickedCountForParity);
  if (!validUpgradesPickedCountForParity) {
    addIssue(`${label}: gameplay.upgradesPickedCount=${formatSafeValue(ownUpgradesPickedCountForParity)} (must be finite non-negative safe integer)`);
  }
  const upgradePicksResult = validateUpgradePickList(
    readOwnField(g, 'upgradesPicked'),
    label,
    {
      maxFrame: validGameplayRenderedFrames ? rawGameplayRenderedFrames : null,
      maxTick: validFinalTick ? ownFinalTick : null,
      minTide: validEffectiveStartTide ? rawEffectiveStartTide : 1,
      maxTide: maxAllowedRunTide,
    },
    issues,
  );
  if (
    validUpgradesPickedCountForParity &&
    upgradePicksResult.isArray &&
    ownUpgradesPickedCountForParity !== upgradePicksResult.length
  ) {
    addIssue(`${label}: gameplay.upgradesPickedCount=${ownUpgradesPickedCountForParity} mismatches gameplay.upgradesPicked.length=${upgradePicksResult.length}`);
  }
  if (ownMode === 'stress') {
    if (upgradePicksResult.isArray && upgradePicksResult.length > 0) {
      addIssue(`${label}: mode=stress cannot have non-empty gameplay.upgradesPicked (got ${upgradePicksResult.length})`);
    }
    if (validUpgradesPickedCountForParity && ownUpgradesPickedCountForParity > 0) {
      addIssue(`${label}: mode=stress cannot have gameplay.upgradesPickedCount=${ownUpgradesPickedCountForParity} > 0`);
    }
  }
  if (
    badAppliedUpgradesReason === null &&
    badPreAppliedUpgradesReason === null &&
    isSafePlainArray(ownAppliedUpgrades) &&
    isSafePlainArray(ownPreAppliedUpgrades) &&
    upgradePicksResult.isArray &&
    upgradePicksResult.allCardIdsValid
  ) {
    const expectedAppliedLen =
      ownPreAppliedUpgrades.length + upgradePicksResult.cardIds.length;
    if (ownAppliedUpgrades.length !== expectedAppliedLen) {
      addIssue(`${label}: gameplay.appliedUpgrades.length=${ownAppliedUpgrades.length} mismatches preAppliedUpgrades(${ownPreAppliedUpgrades.length}) + upgradesPicked(${upgradePicksResult.cardIds.length}) = ${expectedAppliedLen}`);
    } else {
      for (let ui = 0; ui < expectedAppliedLen; ui += 1) {
        const expectedId =
          ui < ownPreAppliedUpgrades.length
            ? (ownPreAppliedUpgrades[ui] as string)
            : upgradePicksResult.cardIds[ui - ownPreAppliedUpgrades.length]!;
        const actualId = ownAppliedUpgrades[ui] as string;
        if (actualId !== expectedId) {
          const sourceLabel =
            ui < ownPreAppliedUpgrades.length
              ? `preAppliedUpgrades[${ui}]`
              : `upgradesPicked[${ui - ownPreAppliedUpgrades.length}].cardId`;
          addIssue(`${label}: gameplay.appliedUpgrades[${ui}]="${actualId}" mismatches expected "${expectedId}" from ${sourceLabel}`);
          break;
        }
      }
    }
  }

  // [R52-4c / R60-8 / R65-2 / R69-2] Core perf stats & perfByTide validation (own-property reads)
  const requireZeroWallDuration = validPerfMeasuredFrames && rawPerfMeasuredFrames === 0;
  const ownWallDurationMs = readOwnField(p, 'wallDurationMs');
  const validWallDuration =
    typeof ownWallDurationMs === 'number' &&
    Number.isFinite(ownWallDurationMs) &&
    (requireZeroWallDuration ? ownWallDurationMs === 0 : ownWallDurationMs > 0);
  if (!validWallDuration) {
    addIssue(`${label}: performance.wallDurationMs=${formatSafeValue(ownWallDurationMs)} (must be ${requireZeroWallDuration ? '0 when measuredFrames === 0' : 'finite > 0'})`);
  }
  const requireZeroCombatWallDuration =
    requireZeroWallDuration || (validCombatFrames && ownCombatFrames === 0);
  const requirePositiveCombatWallDuration =
    !requireZeroCombatWallDuration && validCombatFrames && ownCombatFrames > 0;
  const ownCombatWallDurationMs = readOwnField(p, 'combatWallDurationMs');
  const validCombatWallDuration =
    typeof ownCombatWallDurationMs === 'number' &&
    Number.isFinite(ownCombatWallDurationMs) &&
    (requireZeroCombatWallDuration
      ? ownCombatWallDurationMs === 0
      : requirePositiveCombatWallDuration
        ? ownCombatWallDurationMs > 0
        : ownCombatWallDurationMs >= 0);
  if (!validCombatWallDuration) {
    addIssue(`${label}: performance.combatWallDurationMs=${formatSafeValue(ownCombatWallDurationMs)} (must be ${requireZeroCombatWallDuration ? '0 when combatFrames === 0 or measuredFrames === 0' : requirePositiveCombatWallDuration ? 'finite > 0 when combatFrames > 0' : 'finite >= 0'})`);
  } else if (
    validWallDuration &&
    ownCombatWallDurationMs > (ownWallDurationMs === 0 ? 0 : ownWallDurationMs + 1)
  ) {
    addIssue(`${label}: performance.combatWallDurationMs=${ownCombatWallDurationMs} exceeds wallDurationMs=${ownWallDurationMs}${ownWallDurationMs === 0 ? '' : ' (+ 1ms tolerance)'}`);
  }
  if (!validCombatFrames) {
    addIssue(`${label}: gameplay.combatFrames=${formatSafeValue(ownCombatFrames)} (must be finite non-negative integer)`);
  }
  const requirePositiveEffectiveFps = validPerfMeasuredFrames && rawPerfMeasuredFrames > 0;
  const ownEffectiveFps = readOwnField(p, 'effectiveFps');
  if (
    typeof ownEffectiveFps !== 'number' ||
    !Number.isFinite(ownEffectiveFps) ||
    (requirePositiveEffectiveFps
      ? ownEffectiveFps <= 0
      : requireZeroWallDuration
        ? ownEffectiveFps !== 0
        : ownEffectiveFps < 0)
  ) {
    addIssue(`${label}: performance.effectiveFps=${formatSafeValue(ownEffectiveFps)} (must be ${requirePositiveEffectiveFps ? 'finite > 0 when measuredFrames > 0' : requireZeroWallDuration ? '0 when measuredFrames === 0' : 'finite >= 0'})`);
  } else if (validWallDuration && validPerfMeasuredFrames) {
    const rawExpectedEffectiveFps =
      ownWallDurationMs > 0 ? (rawPerfMeasuredFrames * 1000) / ownWallDurationMs : 0;
    const expectedEffectiveFps = Number.isFinite(rawExpectedEffectiveFps)
      ? roundMetric(rawExpectedEffectiveFps, 2)
      : Number.POSITIVE_INFINITY;
    if (!Number.isFinite(expectedEffectiveFps)) {
      addIssue(`${label}: performance.effectiveFps=${ownEffectiveFps} cannot be verified because derived FPS overflowed (measuredFrames=${rawPerfMeasuredFrames}, wallDurationMs=${ownWallDurationMs})`);
    } else {
      const fpsTolerance =
        expectedEffectiveFps === 0 ? 0 : Math.max(0.25, expectedEffectiveFps * 0.03);
      if (Math.abs(ownEffectiveFps - expectedEffectiveFps) > fpsTolerance) {
        addIssue(`${label}: performance.effectiveFps=${ownEffectiveFps} mismatches derived ${expectedEffectiveFps} (measuredFrames=${rawPerfMeasuredFrames}, wallDurationMs=${ownWallDurationMs}, tol=${roundMetric(fpsTolerance, 2)})`);
      }
    }
  }
  const ownCombatRafDtMs = readOwnField(p, 'combatRafDtMs') as PercentileStats | null | undefined;
  const requirePositiveCombatFps = validCombatFrames && ownCombatFrames > 0;
  const requireZeroCombatFps = requireZeroCombatWallDuration;
  const ownCombatEffectiveFps = readOwnField(p, 'combatEffectiveFps');
  if (
    typeof ownCombatEffectiveFps !== 'number' ||
    !Number.isFinite(ownCombatEffectiveFps) ||
    (requirePositiveCombatFps
      ? ownCombatEffectiveFps <= 0
      : requireZeroCombatFps
        ? ownCombatEffectiveFps !== 0
        : ownCombatEffectiveFps < 0)
  ) {
    addIssue(`${label}: performance.combatEffectiveFps=${formatSafeValue(ownCombatEffectiveFps)} (must be ${requirePositiveCombatFps ? 'finite > 0 when combatFrames > 0' : requireZeroCombatFps ? '0 when combatFrames === 0 or measuredFrames === 0' : 'finite >= 0'})`);
  } else {
    const rawCombatRafCount = readOwnField(ownCombatRafDtMs, 'count');
    const rawCombatRafAvg = readOwnField(ownCombatRafDtMs, 'avg');
    const validCombatRafForFps =
      isValidNonNegativeInt(rawCombatRafCount) &&
      typeof rawCombatRafAvg === 'number' &&
      Number.isFinite(rawCombatRafAvg) &&
      rawCombatRafAvg >= 0;
    let expectedCombatEffectiveFps: number | null = null;
    let combatFpsSource = '';
    if (requireZeroCombatFps) {
      expectedCombatEffectiveFps = 0;
      combatFpsSource = requireZeroWallDuration ? 'measuredFrames(0)' : 'combatFrames(0)';
    } else if (validCombatRafForFps && rawCombatRafCount > 0 && rawCombatRafAvg > 0) {
      const rawExpectedCombatFps = 1000 / rawCombatRafAvg;
      const roundedCombatFps = Number.isFinite(rawExpectedCombatFps)
        ? roundMetric(rawExpectedCombatFps, 2)
        : Number.POSITIVE_INFINITY;
      combatFpsSource = `1000/combatRafDtMs.avg(${rawCombatRafAvg})`;
      if (!Number.isFinite(roundedCombatFps)) {
        addIssue(`${label}: performance.combatEffectiveFps=${ownCombatEffectiveFps} cannot be verified because derived FPS overflowed (${combatFpsSource})`);
      } else {
        expectedCombatEffectiveFps = roundedCombatFps;
      }
    } else if (validCombatRafForFps && validCombatWallDuration && validCombatFrames) {
      const rawExpectedCombatFps = (ownCombatFrames * 1000) / ownCombatWallDurationMs;
      const roundedCombatFps = Number.isFinite(rawExpectedCombatFps)
        ? roundMetric(rawExpectedCombatFps, 2)
        : Number.POSITIVE_INFINITY;
      combatFpsSource = `combatFrames(${ownCombatFrames})*1000/combatWallDurationMs(${ownCombatWallDurationMs})`;
      if (!Number.isFinite(roundedCombatFps)) {
        addIssue(`${label}: performance.combatEffectiveFps=${ownCombatEffectiveFps} cannot be verified because derived FPS overflowed (${combatFpsSource})`);
      } else {
        expectedCombatEffectiveFps = roundedCombatFps;
      }
    } else if (validCombatRafForFps && validCombatFrames && ownCombatWallDurationMs === 0) {
      addIssue(`${label}: performance.combatEffectiveFps=${ownCombatEffectiveFps} cannot be verified because performance.combatWallDurationMs=0 while gameplay.combatFrames=${ownCombatFrames} > 0`);
    }
    if (expectedCombatEffectiveFps !== null) {
      const combatFpsTolerance =
        expectedCombatEffectiveFps === 0 ? 0 : Math.max(0.25, expectedCombatEffectiveFps * 0.03);
      if (Math.abs(ownCombatEffectiveFps - expectedCombatEffectiveFps) > combatFpsTolerance) {
        addIssue(`${label}: performance.combatEffectiveFps=${ownCombatEffectiveFps} mismatches derived ${expectedCombatEffectiveFps} (${combatFpsSource}, tol=${roundMetric(combatFpsTolerance, 2)})`);
      }
    }
  }
  const rawCombatLongTaskCount = readOwnField(p, 'combatLongTaskCount');
  const validCombatLongTaskCount = isValidNonNegativeInt(rawCombatLongTaskCount);
  if (!validCombatLongTaskCount) {
    addIssue(`${label}: performance.combatLongTaskCount=${formatSafeValue(rawCombatLongTaskCount)} (must be finite non-negative integer)`);
  }
  const rawBootLongTaskCount = readOwnField(p, 'bootLongTaskCount');
  const validBootLongTaskCount = isValidNonNegativeInt(rawBootLongTaskCount);
  if (!validBootLongTaskCount) {
    addIssue(`${label}: performance.bootLongTaskCount=${formatSafeValue(rawBootLongTaskCount)} (must be finite non-negative integer)`);
  }
  const rawLongTaskCount = readOwnField(p, 'longTaskCount');
  const validLongTaskCount = isValidNonNegativeInt(rawLongTaskCount);
  if (!validLongTaskCount) {
    addIssue(`${label}: performance.longTaskCount=${formatSafeValue(rawLongTaskCount)} (must be finite non-negative integer)`);
  } else if (validBootLongTaskCount && validCombatLongTaskCount) {
    const expectedLongTaskCount = rawBootLongTaskCount + rawCombatLongTaskCount;
    if (
      !Number.isSafeInteger(expectedLongTaskCount) ||
      rawLongTaskCount !== expectedLongTaskCount
    ) {
      addIssue(`${label}: performance.longTaskCount=${rawLongTaskCount} mismatches bootLongTaskCount(${rawBootLongTaskCount}) + combatLongTaskCount(${rawCombatLongTaskCount}) = ${expectedLongTaskCount}`);
    }
  }
  const rawBootMaxLongTaskMs = readOwnField(p, 'bootMaxLongTaskMs');
  const validBootMaxLongTaskMs =
    typeof rawBootMaxLongTaskMs === 'number' &&
    Number.isFinite(rawBootMaxLongTaskMs) &&
    rawBootMaxLongTaskMs >= 0;
  if (!validBootMaxLongTaskMs) {
    addIssue(`${label}: performance.bootMaxLongTaskMs=${formatSafeValue(rawBootMaxLongTaskMs)} (must be finite >= 0)`);
  }
  const rawCombatMaxLongTaskMs = readOwnField(p, 'combatMaxLongTaskMs');
  const validCombatMaxLongTaskMs =
    typeof rawCombatMaxLongTaskMs === 'number' &&
    Number.isFinite(rawCombatMaxLongTaskMs) &&
    rawCombatMaxLongTaskMs >= 0;
  if (!validCombatMaxLongTaskMs) {
    addIssue(`${label}: performance.combatMaxLongTaskMs=${formatSafeValue(rawCombatMaxLongTaskMs)} (must be finite >= 0)`);
  }
  const rawMaxLongTaskMs = readOwnField(p, 'maxLongTaskMs');
  const validMaxLongTaskMs =
    typeof rawMaxLongTaskMs === 'number' &&
    Number.isFinite(rawMaxLongTaskMs) &&
    rawMaxLongTaskMs >= 0;
  if (!validMaxLongTaskMs) {
    addIssue(`${label}: performance.maxLongTaskMs=${formatSafeValue(rawMaxLongTaskMs)} (must be finite >= 0)`);
  }
  if (validBootLongTaskCount && validBootMaxLongTaskMs) {
    if (rawBootLongTaskCount === 0 && rawBootMaxLongTaskMs !== 0) {
      addIssue(`${label}: performance.bootMaxLongTaskMs=${rawBootMaxLongTaskMs} (must be 0 when bootLongTaskCount=0)`);
    } else if (rawBootLongTaskCount > 0 && rawBootMaxLongTaskMs < 50) {
      addIssue(`${label}: performance.bootMaxLongTaskMs=${rawBootMaxLongTaskMs} (must be >= 50ms when bootLongTaskCount=${rawBootLongTaskCount} > 0)`);
    }
  }
  if (validCombatLongTaskCount && validCombatMaxLongTaskMs) {
    if (rawCombatLongTaskCount === 0 && rawCombatMaxLongTaskMs !== 0) {
      addIssue(`${label}: performance.combatMaxLongTaskMs=${rawCombatMaxLongTaskMs} (must be 0 when combatLongTaskCount=0)`);
    } else if (rawCombatLongTaskCount > 0 && rawCombatMaxLongTaskMs < 50) {
      addIssue(`${label}: performance.combatMaxLongTaskMs=${rawCombatMaxLongTaskMs} (must be >= 50ms when combatLongTaskCount=${rawCombatLongTaskCount} > 0)`);
    }
  }
  if (validLongTaskCount && validMaxLongTaskMs) {
    if (rawLongTaskCount === 0 && rawMaxLongTaskMs !== 0) {
      addIssue(`${label}: performance.maxLongTaskMs=${rawMaxLongTaskMs} (must be 0 when longTaskCount=0)`);
    } else if (rawLongTaskCount > 0 && rawMaxLongTaskMs < 50) {
      addIssue(`${label}: performance.maxLongTaskMs=${rawMaxLongTaskMs} (must be >= 50ms when longTaskCount=${rawLongTaskCount} > 0)`);
    }
  }
  if (validMaxLongTaskMs && validBootMaxLongTaskMs && validCombatMaxLongTaskMs) {
    const expectedMaxLongTaskMs = Math.max(rawBootMaxLongTaskMs, rawCombatMaxLongTaskMs);
    if (roundMetric(Math.abs(rawMaxLongTaskMs - expectedMaxLongTaskMs), 6) > 0.01) {
      addIssue(`${label}: performance.maxLongTaskMs=${rawMaxLongTaskMs} mismatches max(bootMaxLongTaskMs=${rawBootMaxLongTaskMs}, combatMaxLongTaskMs=${rawCombatMaxLongTaskMs}) = ${expectedMaxLongTaskMs} (tol=0.01ms)`);
    }
  } else if (
    validMaxLongTaskMs &&
    validCombatMaxLongTaskMs &&
    rawMaxLongTaskMs < rawCombatMaxLongTaskMs &&
    roundMetric(rawCombatMaxLongTaskMs - rawMaxLongTaskMs, 6) > 0.01
  ) {
    addIssue(`${label}: performance.maxLongTaskMs=${rawMaxLongTaskMs} is less than combatMaxLongTaskMs=${rawCombatMaxLongTaskMs} (tol=0.01ms)`);
  } else if (
    validMaxLongTaskMs &&
    validBootMaxLongTaskMs &&
    rawMaxLongTaskMs < rawBootMaxLongTaskMs &&
    roundMetric(rawBootMaxLongTaskMs - rawMaxLongTaskMs, 6) > 0.01
  ) {
    addIssue(`${label}: performance.maxLongTaskMs=${rawMaxLongTaskMs} is less than bootMaxLongTaskMs=${rawBootMaxLongTaskMs} (tol=0.01ms)`);
  }
  const rawCombatLongTasks = readOwnField(p, 'combatLongTasks');
  if (!isSafePlainArray(rawCombatLongTasks)) {
    addIssue(`${label}: performance.combatLongTasks must be an array (got ${formatSafeValue(rawCombatLongTasks)})`);
  } else {
    const maxCombatLongTasksCap = 50;
    if (validCombatLongTaskCount) {
      const expectedEntryCount = Math.min(rawCombatLongTaskCount, maxCombatLongTasksCap);
      if (rawCombatLongTasks.length !== expectedEntryCount) {
        addIssue(`${label}: performance.combatLongTasks.length=${rawCombatLongTasks.length} (expected ${expectedEntryCount} for combatLongTaskCount=${rawCombatLongTaskCount}, cap=${maxCombatLongTasksCap})`);
      }
    } else if (rawCombatLongTasks.length > maxCombatLongTasksCap) {
      addIssue(`${label}: performance.combatLongTasks.length=${rawCombatLongTasks.length} exceeds cap ${maxCombatLongTasksCap}`);
    }
    const scanLen = Math.min(rawCombatLongTasks.length, maxCombatLongTasksCap);
    let allEntriesValid = true;
    let maxEntryDurationMs = 0;
    for (let lti = 0; lti < scanLen; lti += 1) {
      if (
        !Object.prototype.hasOwnProperty.call(rawCombatLongTasks, lti) ||
        !isPlainObject(rawCombatLongTasks[lti])
      ) {
        addIssue(`${label}: performance.combatLongTasks[${lti}] must be a plain object entry`);
        allEntriesValid = false;
        break;
      }
      const entry = rawCombatLongTasks[lti];
      let entryInvalid = false;
      const entryDurationMs = readOwnField(entry, 'durationMs');
      if (
        typeof entryDurationMs !== 'number' ||
        !Number.isFinite(entryDurationMs) ||
        entryDurationMs < 50
      ) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].durationMs=${formatSafeValue(entryDurationMs)} (must be finite >= 50ms)`);
        entryInvalid = true;
      } else {
        if (entryDurationMs > maxEntryDurationMs) {
          maxEntryDurationMs = entryDurationMs;
        }
        if (
          validCombatMaxLongTaskMs &&
          roundMetric(entryDurationMs - rawCombatMaxLongTaskMs, 6) > 0.01
        ) {
          addIssue(`${label}: performance.combatLongTasks[${lti}].durationMs=${entryDurationMs} exceeds combatMaxLongTaskMs=${rawCombatMaxLongTaskMs} (tol=0.01ms)`);
          entryInvalid = true;
        }
      }
      const entryStartMs = readOwnField(entry, 'startMs');
      if (typeof entryStartMs !== 'number' || !Number.isFinite(entryStartMs) || entryStartMs < 0) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].startMs=${formatSafeValue(entryStartMs)} (must be finite >= 0)`);
        entryInvalid = true;
      }
      const entryFrame = readOwnField(entry, 'frame');
      if (
        typeof entryFrame !== 'number' ||
        !Number.isSafeInteger(entryFrame) ||
        entryFrame < 0
      ) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].frame=${formatSafeValue(entryFrame)} (must be non-negative safe integer)`);
        entryInvalid = true;
      } else if (validGameplayWarmupFrames && entryFrame <= rawGameplayWarmupFrames) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].frame=${entryFrame} is below measured combat start frame ${rawGameplayWarmupFrames + 1} (warmupFrames=${rawGameplayWarmupFrames})`);
        entryInvalid = true;
      } else if (validGameplayRenderedFrames && entryFrame > rawGameplayRenderedFrames) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].frame=${entryFrame} exceeds gameplay.renderedFrames=${rawGameplayRenderedFrames}`);
        entryInvalid = true;
      } else if (validGameplayWarmupFrames && validGameplayMeasuredFrames) {
        const rawMeasuredEnd = rawGameplayWarmupFrames + rawGameplayMeasuredFrames;
        const maxCombatLongTaskFrame =
          ownMode === 'normal' && (ownOutcome === 'victory' || ownOutcome === 'defeat')
            ? validGameplayRenderedFrames
              ? Math.min(rawGameplayRenderedFrames, rawMeasuredEnd + 1)
              : rawMeasuredEnd + 1
            : rawMeasuredEnd;
        if (Number.isSafeInteger(maxCombatLongTaskFrame) && entryFrame > maxCombatLongTaskFrame) {
          addIssue(`${label}: performance.combatLongTasks[${lti}].frame=${entryFrame} exceeds max combat frame ${maxCombatLongTaskFrame} (warmupFrames=${rawGameplayWarmupFrames}, measuredFrames=${rawGameplayMeasuredFrames}, renderedFrames=${formatSafeValue(rawGameplayRenderedFrames)})`);
          entryInvalid = true;
        }
      }
      const entryTide = readOwnField(entry, 'tide');
      if (
        typeof entryTide !== 'number' ||
        !Number.isSafeInteger(entryTide) ||
        entryTide < 1
      ) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].tide=${formatSafeValue(entryTide)} (must be positive safe integer)`);
        entryInvalid = true;
      } else if (validEffectiveStartTide && entryTide < rawEffectiveStartTide) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].tide=${entryTide} is below effective startTide=${rawEffectiveStartTide}`);
        entryInvalid = true;
      } else if (validFinalTide && entryTide > ownFinalTide) {
        addIssue(`${label}: performance.combatLongTasks[${lti}].tide=${entryTide} exceeds gameplay.finalTide=${ownFinalTide}`);
        entryInvalid = true;
      }
      const entryPhase = readOwnField(entry, 'phase');
      if (entryPhase !== 'combat') {
        addIssue(`${label}: performance.combatLongTasks[${lti}].phase=${formatSafeValue(entryPhase)} (must be "combat")`);
        entryInvalid = true;
      }
      if (entryInvalid) {
        allEntriesValid = false;
        break;
      }
    }
    if (
      allEntriesValid &&
      validCombatLongTaskCount &&
      validCombatMaxLongTaskMs &&
      rawCombatLongTaskCount > 0 &&
      rawCombatLongTaskCount <= maxCombatLongTasksCap &&
      rawCombatLongTasks.length === rawCombatLongTaskCount &&
      roundMetric(Math.abs(maxEntryDurationMs - rawCombatMaxLongTaskMs), 6) > 0.01
    ) {
      addIssue(`${label}: performance.combatLongTasks max durationMs=${maxEntryDurationMs} mismatches combatMaxLongTaskMs=${rawCombatMaxLongTaskMs} (tol=0.01ms)`);
    }
  }
  if (!validPerfMeasuredFrames) {
    addIssue(`${label}: performance.measuredFrames=${formatSafeValue(rawPerfMeasuredFrames)} (must be finite non-negative integer)`);
  }
  // [R63-6] Physical subset bound: combatFrames <= measuredFrames
  if (validCombatFrames && validGameplayMeasuredFrames && ownCombatFrames > rawGameplayMeasuredFrames) {
    addIssue(`${label}: gameplay.combatFrames=${ownCombatFrames} exceeds gameplay.measuredFrames=${rawGameplayMeasuredFrames}`);
  } else if (
    validCombatFrames &&
    validPerfMeasuredFrames &&
    ownCombatFrames > rawPerfMeasuredFrames
  ) {
    addIssue(`${label}: gameplay.combatFrames=${ownCombatFrames} exceeds performance.measuredFrames=${rawPerfMeasuredFrames}`);
  }

  const ownFrameWorkMs = readOwnField(p, 'frameWorkMs') as PercentileStats | null | undefined;
  const frameWorkIssues = validateFrameWorkStats(ownFrameWorkMs, `${label}: performance.frameWorkMs`, {
    requirePositiveCount: validPerfMeasuredFrames && rawPerfMeasuredFrames > 0,
    ...(validPerfMeasuredFrames ? { expectedCount: rawPerfMeasuredFrames } : {}),
  });
  safeAppendAll(issues, frameWorkIssues);

  const ownCombatFrameWorkMs = readOwnField(p, 'combatFrameWorkMs') as
    | PercentileStats
    | null
    | undefined;
  const combatFrameWorkIssues = validateFrameWorkStats(
    ownCombatFrameWorkMs,
    `${label}: performance.combatFrameWorkMs`,
    {
      requirePositiveCount: validCombatFrames && ownCombatFrames > 0,
      ...(validCombatFrames ? { expectedCount: ownCombatFrames } : {}),
    },
  );
  safeAppendAll(issues, combatFrameWorkIssues);

  // [R63-6] Physical subset bounds: combatFrameWorkMs ⊆ frameWorkMs (count, min, max, weighted sum)
  const fwOwnCount = readOwnField(ownFrameWorkMs, 'count');
  const cfwOwnCount = readOwnField(ownCombatFrameWorkMs, 'count');
  if (
    isValidNonNegativeInt(fwOwnCount) &&
    isValidNonNegativeInt(cfwOwnCount) &&
    cfwOwnCount > fwOwnCount
  ) {
    addIssue(`${label}: performance.combatFrameWorkMs.count=${cfwOwnCount} exceeds performance.frameWorkMs.count=${fwOwnCount} (combatFrameWorkMs must be a subset of frameWorkMs)`);
  }
  if (
    frameWorkIssues.length === 0 &&
    combatFrameWorkIssues.length === 0 &&
    isPlainObject(ownFrameWorkMs) &&
    isPlainObject(ownCombatFrameWorkMs)
  ) {
    const fwCount = readOwnField(ownFrameWorkMs, 'count');
    const cfwCount = readOwnField(ownCombatFrameWorkMs, 'count');
    const fwMin = readOwnField(ownFrameWorkMs, 'min');
    const fwMax = readOwnField(ownFrameWorkMs, 'max');
    const fwAvg = readOwnField(ownFrameWorkMs, 'avg');
    const cfwMin = readOwnField(ownCombatFrameWorkMs, 'min');
    const cfwMax = readOwnField(ownCombatFrameWorkMs, 'max');
    const cfwAvg = readOwnField(ownCombatFrameWorkMs, 'avg');
    if (
      typeof fwCount === 'number' &&
      typeof cfwCount === 'number' &&
      typeof fwMin === 'number' &&
      typeof fwMax === 'number' &&
      typeof fwAvg === 'number' &&
      typeof cfwMin === 'number' &&
      typeof cfwMax === 'number' &&
      typeof cfwAvg === 'number' &&
      cfwCount > 0 &&
      fwCount > 0 &&
      cfwCount <= fwCount
    ) {
      const WORK_SUBSET_TOL = 0.002;
      if (cfwCount === fwCount) {
        const parityFields: readonly (Exclude<keyof PercentileStats, 'count'>)[] = [
          'min',
          'avg',
          'p50',
          'p95',
          'p99',
          'max',
        ];
        for (let fi = 0; fi < parityFields.length; fi += 1) {
          const field = parityFields[fi]!;
          const cfwVal = readOwnField(ownCombatFrameWorkMs, field);
          const fwVal = readOwnField(ownFrameWorkMs, field);
          if (
            typeof cfwVal === 'number' &&
            typeof fwVal === 'number' &&
            Math.abs(cfwVal - fwVal) > WORK_SUBSET_TOL
          ) {
            addIssue(`${label}: performance.combatFrameWorkMs.${field}=${cfwVal} mismatches performance.frameWorkMs.${field}=${fwVal} when count=${cfwCount} is equal (tol=${WORK_SUBSET_TOL}ms)`);
          }
        }
      } else {
        if (cfwMin < fwMin - WORK_SUBSET_TOL) {
          addIssue(`${label}: performance.combatFrameWorkMs.min=${cfwMin} is below performance.frameWorkMs.min=${fwMin} (tol=${WORK_SUBSET_TOL}ms; combatFrameWorkMs must be a subset of frameWorkMs)`);
        }
        if (cfwMax > fwMax + WORK_SUBSET_TOL) {
          addIssue(`${label}: performance.combatFrameWorkMs.max=${cfwMax} exceeds performance.frameWorkMs.max=${fwMax} (tol=${WORK_SUBSET_TOL}ms; combatFrameWorkMs must be a subset of frameWorkMs)`);
        }
        const cfwSum = cfwCount * cfwAvg;
        const fwSum = fwCount * fwAvg;
        const sumTol = Math.max(0.05, fwCount * 0.002);
        const upperSum = fwSum + sumTol;
        if (
          !Number.isFinite(cfwSum) ||
          !Number.isFinite(fwSum) ||
          !Number.isFinite(sumTol) ||
          !Number.isFinite(upperSum)
        ) {
          addIssue(`${label}: performance.combatFrameWorkMs subset-sum overflowed against performance.frameWorkMs (cfwCount=${cfwCount}, cfwAvg=${cfwAvg}, fwCount=${fwCount}, fwAvg=${fwAvg})`);
        } else if (cfwSum > upperSum) {
          addIssue(`${label}: performance.combatFrameWorkMs total work count*avg=${roundMetric(cfwSum, 3)}ms exceeds performance.frameWorkMs count*avg=${roundMetric(fwSum, 3)}ms (tol=${roundMetric(sumTol, 3)}ms; combatFrameWorkMs must be a subset of frameWorkMs)`);
        }
      }
    }
  }

  const ownSimActiveCombatFrameWorkMs = readOwnField(p, 'simActiveCombatFrameWorkMs') as
    | PercentileStats
    | null
    | undefined;
  const validOwnHitstopFrozen = isValidNonNegativeInt(hitstopFrozen);
  const hasValidSimActiveTarget =
    validCombatFrames && validOwnHitstopFrozen && hitstopFrozen <= ownCombatFrames;
  const simActiveFrameWorkIssues = validateFrameWorkStats(
    ownSimActiveCombatFrameWorkMs,
    `${label}: performance.simActiveCombatFrameWorkMs`,
    {
      requirePositiveCount: hasValidSimActiveTarget && ownCombatFrames - hitstopFrozen > 0,
      ...(hasValidSimActiveTarget ? { expectedCount: ownCombatFrames - hitstopFrozen } : {}),
    },
  );
  safeAppendAll(issues, simActiveFrameWorkIssues);

  // [R55-4 / R60-7 / R60-8 / R63-6 / R67-5] Validate rafDtMs and combatRafDtMs while respecting legitimate real-browser
  // interval drops (measured frame 1 baseline, mid-run screenshot pauses, and combat segment transitions across up to 1000 endless tides),
  // plus combatRafDtMs ⊆ rafDtMs subset bounds, work/rAF-sum <= wallDurationMs bounds, and rAF-max vs work-min ordering.
  const rawPerfByTide: unknown = readOwnField(p, 'perfByTide');
  let activePerfTideCount = 0;
  if (isPlainObject(rawPerfByTide)) {
    const perfKeys = Object.keys(rawPerfByTide);
    for (let i = 0; i < perfKeys.length && activePerfTideCount < MAX_ENDLESS_TIDE_CAP; i += 1) {
      const tideKey = perfKeys[i]!;
      if (!/^[1-9]\d*$/.test(tideKey)) {
        continue;
      }
      const slice: unknown = rawPerfByTide[tideKey];
      if (!isPlainObject(slice)) {
        continue;
      }
      const sliceCf = Object.prototype.hasOwnProperty.call(slice, 'combatFrames')
        ? slice['combatFrames']
        : undefined;
      if (isValidNonNegativeInt(sliceCf) && sliceCf > 0) {
        activePerfTideCount += 1;
      }
    }
  }

  let shotCount = 0;
  if (envScreenshotsEnabled === true && isSafePlainArray(ownScreenshots)) {
    const maxShotScan = Math.min(ownScreenshots.length, 16);
    for (let i = 0; i < maxShotScan; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(ownScreenshots, i) || !isPlainObject(ownScreenshots[i])) {
        break;
      }
      shotCount += 1;
    }
  }
  // [R71-3] Account for 1 extra rAF boundary drop from the normal-mode steady-baseline host GC pause/resume,
  // which can only fire after clearing at least one tide and returning from upgrade -> combat (finalTide > effectiveStartTide),
  // keeping Tide-1 defeats, --start-tide=N same-tide endings, and stress runs strictly bounded.
  const readValidJumpStartTide = (v: unknown): number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 2 ? v : 1;
  const effectiveStartTideForRaf = Math.max(
    readValidJumpStartTide(ownStartTide),
    readValidJumpStartTide(ownRequestedStartTide),
    readValidJumpStartTide(readOwnField(env, 'startTide')),
  );
  const canHaveSteadyBaselineDrop =
    ownMode === 'normal' && validFinalTide && ownFinalTide > effectiveStartTideForRaf;
  const maxRafPauseDrops =
    (envScreenshotsEnabled === true ? shotCount + 2 : 0) + (canHaveSteadyBaselineDrop ? 1 : 0);

  const maxExpectedRafDtCount = validPerfMeasuredFrames
    ? Math.max(0, rawPerfMeasuredFrames - 1)
    : 0;
  const minExpectedRafDtCount = validPerfMeasuredFrames
    ? Math.max(0, rawPerfMeasuredFrames - 1 - maxRafPauseDrops)
    : 0;
  const rafDtStats = readOwnField(p, 'rafDtMs') as PercentileStats | null | undefined;
  const rafDtIssues = validateFrameWorkStats(rafDtStats, `${label}: performance.rafDtMs`, {
    requirePositiveCount: validPerfMeasuredFrames && minExpectedRafDtCount > 0,
    ...(validPerfMeasuredFrames && rawPerfMeasuredFrames === 0 ? { expectedCount: 0 } : {}),
  });
  safeAppendAll(issues, rafDtIssues);
  const rafDtOwnCount = readOwnField(rafDtStats, 'count');
  if (
    validPerfMeasuredFrames &&
    rawPerfMeasuredFrames > 0 &&
    isValidNonNegativeInt(rafDtOwnCount)
  ) {
    if (rafDtOwnCount > maxExpectedRafDtCount) {
      addIssue(`${label}: performance.rafDtMs.count=${rafDtOwnCount} exceeds max expected ${maxExpectedRafDtCount} (performance.measuredFrames=${rawPerfMeasuredFrames} - 1)`);
    } else if (rafDtOwnCount > 0 && rafDtOwnCount < minExpectedRafDtCount) {
      addIssue(`${label}: performance.rafDtMs.count=${rafDtOwnCount} is below minimum expected ${minExpectedRafDtCount} for measuredFrames=${rawPerfMeasuredFrames}`);
    }
  }

  // [R70-4 / R76-1] Full own-property validation on gameplay.tideTimeline (dense array, plain objects,
  // strictly ascending tide in [effectiveMinTide, finalTide], monotonic startTick<=endTick<=finalTick,
  // hpStart/hpEnd/hpLost >= 0 with hpLost >= hpStart - hpEnd - 0.02, killsInTide sum <= kills
  // (=== kills when warmupFrames=0 and startTide=1), overheatsInTide sum === gameplay.overheatCount,
  // combatFrames sum === gameplay.combatFrames, mutually exclusive redlineFrames/overheatedFrames
  // with exact sums, dense 4-tuple throttleTierFrames with entry sum <= combatFrames & per-tier sums,
  // peakConcurrent domain/zero-combat binding, terminal tide/hpEnd binding, and perfByTide parity).
  let activeTimelineTides = 0;
  const ownTideTimeline = readOwnField(g, 'tideTimeline');
  const ownOverheatCountForTl = readOwnField(g, 'overheatCount');
  const validOverheatCountForTl = isValidNonNegativeInt(ownOverheatCountForTl);
  const ownRedlineFramesForTl = readOwnField(g, 'redlineFrames');
  const validRedlineFramesForTl = isValidNonNegativeInt(ownRedlineFramesForTl);
  const ownOverheatedFramesForTl = readOwnField(g, 'overheatedFrames');
  const validOverheatedFramesForTl = isValidNonNegativeInt(ownOverheatedFramesForTl);
  const ownThrottleTierFramesForTl = readOwnField(g, 'throttleTierFrames');
  const validThrottleTierFramesForTl = hasValidThrottleTierFrames(ownThrottleTierFramesForTl);
  const ownFinalHpForTl = readOwnField(g, 'finalHp');
  const validFinalHpForTl =
    typeof ownFinalHpForTl === 'number' && Number.isFinite(ownFinalHpForTl) && ownFinalHpForTl >= 0;
  const effectiveMinTimelineTide = validEffectiveStartTide ? rawEffectiveStartTide : 1;
  const perfByTidePlainForTl = isPlainObject(rawPerfByTide);
  const enforcePerfByTideForTl = optEnforcePerfByTideSum;
  if (!isSafePlainArray(ownTideTimeline)) {
    addIssue(`${label}: gameplay.tideTimeline must be an array (got ${formatSafeValue(ownTideTimeline)})`);
  } else if (ownTideTimeline.length > MAX_ENDLESS_TIDE_CAP) {
    addIssue(`${label}: gameplay.tideTimeline.length=${ownTideTimeline.length} exceeds max ${MAX_ENDLESS_TIDE_CAP}`);
  } else {
    const maxTimelineErrorEntries = 8;
    let badTimelineEntryCount = 0;
    let prevTimelineTide: number | null = null;
    let prevTimelineEndTick: number | null = null;
    let lastEntryValidTide: number | null = null;
    let lastEntryValidHpEnd: number | null = null;
    let sumTimelineOverheats = 0;
    let sumTimelineCombatFrames = 0;
    let sumTimelineKills = 0;
    let sumTimelineRedlineFrames = 0;
    let sumTimelineOverheatedFrames = 0;
    const sumTimelineTierFrames: [number, number, number, number] = [0, 0, 0, 0];
    let allTimelineStructValid = true;
    let allTimelineOverheatsValid = true;
    let allTimelineCombatFramesValid = true;
    let allTimelineKillsValid = true;
    let allTimelineRedlineValid = true;
    let allTimelineOverheatedValid = true;
    let allTimelineThrottleTiersValid = true;
    const timelineCombatByTide = new Map<string, number>();

    for (let i = 0; i < ownTideTimeline.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(ownTideTimeline, i)) {
        if (badTimelineEntryCount < maxTimelineErrorEntries) {
          addIssue(`${label}: gameplay.tideTimeline[${i}] is a sparse hole`);
          badTimelineEntryCount += 1;
        }
        allTimelineStructValid = false;
        allTimelineOverheatsValid = false;
        allTimelineCombatFramesValid = false;
        allTimelineKillsValid = false;
        allTimelineRedlineValid = false;
        allTimelineOverheatedValid = false;
        allTimelineThrottleTiersValid = false;
        continue;
      }
      const entry: unknown = ownTideTimeline[i];
      if (!isStrictPlainObject(entry)) {
        if (badTimelineEntryCount < maxTimelineErrorEntries) {
          addIssue(`${label}: gameplay.tideTimeline[${i}] must be a plain object (got ${formatSafeValue(entry)})`);
          badTimelineEntryCount += 1;
        }
        allTimelineStructValid = false;
        allTimelineOverheatsValid = false;
        allTimelineCombatFramesValid = false;
        allTimelineKillsValid = false;
        allTimelineRedlineValid = false;
        allTimelineOverheatedValid = false;
        allTimelineThrottleTiersValid = false;
        continue;
      }
      const pushEntryIssue = (msg: string): void => {
        if (badTimelineEntryCount < maxTimelineErrorEntries) {
          addIssue(msg);
        }
      };
      let entryBad = false;
      const isLastTimelineEntry = i === ownTideTimeline.length - 1;

      const entryTide = readOwnField(entry, 'tide');
      let entryTideValid = false;
      if (typeof entryTide !== 'number' || !Number.isSafeInteger(entryTide) || entryTide < 1) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].tide=${formatSafeValue(entryTide)} (must be finite positive safe integer)`,
        );
        entryBad = true;
      } else {
        if (isLastTimelineEntry) {
          lastEntryValidTide = entryTide;
        }
        let tideInOrderAndRange = true;
        if (prevTimelineTide !== null && entryTide <= prevTimelineTide) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].tide=${entryTide} must be strictly ascending after tide=${prevTimelineTide}`,
          );
          entryBad = true;
          tideInOrderAndRange = false;
        } else {
          prevTimelineTide = entryTide;
        }
        if (entryTide < effectiveMinTimelineTide) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].tide=${entryTide} is below effective min tide=${effectiveMinTimelineTide}`,
          );
          entryBad = true;
          tideInOrderAndRange = false;
        } else if (validFinalTide && entryTide > ownFinalTide) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].tide=${entryTide} exceeds gameplay.finalTide=${ownFinalTide}`,
          );
          entryBad = true;
          tideInOrderAndRange = false;
        }
        entryTideValid = tideInOrderAndRange;
      }

      const entryStartTick = readOwnField(entry, 'startTick');
      const entryEndTick = readOwnField(entry, 'endTick');
      const validStartTick =
        typeof entryStartTick === 'number' &&
        Number.isSafeInteger(entryStartTick) &&
        entryStartTick >= 0;
      const validEndTick =
        typeof entryEndTick === 'number' &&
        Number.isSafeInteger(entryEndTick) &&
        entryEndTick >= 0;
      if (!validStartTick) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].startTick=${formatSafeValue(entryStartTick)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
      } else {
        if (validFinalTick && entryStartTick > ownFinalTick) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].startTick=${entryStartTick} exceeds gameplay.finalTick=${ownFinalTick}`,
          );
          entryBad = true;
        }
        if (prevTimelineEndTick !== null && entryStartTick < prevTimelineEndTick) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].startTick=${entryStartTick} is below previous entry endTick=${prevTimelineEndTick} (must be monotonic non-decreasing)`,
          );
          entryBad = true;
        }
      }
      if (!validEndTick) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].endTick=${formatSafeValue(entryEndTick)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
      } else {
        if (validStartTick && entryStartTick > entryEndTick) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].startTick=${entryStartTick} exceeds endTick=${entryEndTick}`,
          );
          entryBad = true;
        }
        if (validFinalTick && entryEndTick > ownFinalTick) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].endTick=${entryEndTick} exceeds gameplay.finalTick=${ownFinalTick}`,
          );
          entryBad = true;
        }
        if (prevTimelineEndTick === null || entryEndTick > prevTimelineEndTick) {
          prevTimelineEndTick = entryEndTick;
        }
      }

      const entryHpStart = readOwnField(entry, 'hpStart');
      const entryHpEnd = readOwnField(entry, 'hpEnd');
      const entryHpLost = readOwnField(entry, 'hpLost');
      const validHpStart =
        typeof entryHpStart === 'number' && Number.isFinite(entryHpStart) && entryHpStart >= 0;
      const validHpEnd =
        typeof entryHpEnd === 'number' && Number.isFinite(entryHpEnd) && entryHpEnd >= 0;
      const validHpLost =
        typeof entryHpLost === 'number' && Number.isFinite(entryHpLost) && entryHpLost >= 0;
      if (!validHpStart) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].hpStart=${formatSafeValue(entryHpStart)} (must be finite number >= 0)`,
        );
        entryBad = true;
      }
      if (!validHpEnd) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].hpEnd=${formatSafeValue(entryHpEnd)} (must be finite number >= 0)`,
        );
        entryBad = true;
      } else if (isLastTimelineEntry) {
        lastEntryValidHpEnd = entryHpEnd;
      }
      if (!validHpLost) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].hpLost=${formatSafeValue(entryHpLost)} (must be finite number >= 0)`,
        );
        entryBad = true;
      }
      if (validHpStart && validHpEnd && validHpLost) {
        const netHpDrop = entryHpStart - entryHpEnd;
        if (!Number.isFinite(netHpDrop) || roundMetric(netHpDrop - entryHpLost, 6) > 0.02) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].hpLost=${entryHpLost} is below hpStart(${entryHpStart}) - hpEnd(${entryHpEnd}) = ${roundMetric(netHpDrop, 4)} (tol=0.02)`,
          );
          entryBad = true;
        }
      }

      const entryKills = readOwnField(entry, 'killsInTide');
      if (
        typeof entryKills !== 'number' ||
        !Number.isSafeInteger(entryKills) ||
        entryKills < 0
      ) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].killsInTide=${formatSafeValue(entryKills)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
        allTimelineKillsValid = false;
      } else {
        sumTimelineKills += entryKills;
      }

      const entryOverheats = readOwnField(entry, 'overheatsInTide');
      if (
        typeof entryOverheats !== 'number' ||
        !Number.isSafeInteger(entryOverheats) ||
        entryOverheats < 0
      ) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].overheatsInTide=${formatSafeValue(entryOverheats)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
        allTimelineOverheatsValid = false;
      } else {
        sumTimelineOverheats += entryOverheats;
      }

      const entryCombatFrames = readOwnField(entry, 'combatFrames');
      let validEntryCombatFrames: number | null = null;
      if (
        typeof entryCombatFrames !== 'number' ||
        !Number.isSafeInteger(entryCombatFrames) ||
        entryCombatFrames < 0
      ) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].combatFrames=${formatSafeValue(entryCombatFrames)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
        allTimelineCombatFramesValid = false;
      } else {
        validEntryCombatFrames = entryCombatFrames;
        sumTimelineCombatFrames += entryCombatFrames;
      }

      const entryRedline = readOwnField(entry, 'redlineFrames');
      const validEntryRedline =
        typeof entryRedline === 'number' &&
        Number.isSafeInteger(entryRedline) &&
        entryRedline >= 0;
      if (!validEntryRedline) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].redlineFrames=${formatSafeValue(entryRedline)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
        allTimelineRedlineValid = false;
      } else {
        sumTimelineRedlineFrames += entryRedline;
        if (validEntryCombatFrames !== null && entryRedline > validEntryCombatFrames) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].redlineFrames=${entryRedline} exceeds combatFrames=${validEntryCombatFrames}`,
          );
          entryBad = true;
        }
      }

      const entryOverheated = readOwnField(entry, 'overheatedFrames');
      const validEntryOverheated =
        typeof entryOverheated === 'number' &&
        Number.isSafeInteger(entryOverheated) &&
        entryOverheated >= 0;
      if (!validEntryOverheated) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].overheatedFrames=${formatSafeValue(entryOverheated)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
        allTimelineOverheatedValid = false;
      } else {
        sumTimelineOverheatedFrames += entryOverheated;
        if (validEntryCombatFrames !== null && entryOverheated > validEntryCombatFrames) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].overheatedFrames=${entryOverheated} exceeds combatFrames=${validEntryCombatFrames}`,
          );
          entryBad = true;
        }
      }

      if (
        validEntryCombatFrames !== null &&
        validEntryRedline &&
        validEntryOverheated &&
        entryRedline <= validEntryCombatFrames &&
        entryOverheated <= validEntryCombatFrames
      ) {
        const entryHeatSum = entryRedline + entryOverheated;
        if (!Number.isSafeInteger(entryHeatSum) || entryHeatSum > validEntryCombatFrames) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}] redlineFrames(${entryRedline}) + overheatedFrames(${entryOverheated}) = ${entryHeatSum} exceeds combatFrames=${validEntryCombatFrames} (mutually exclusive)`,
          );
          entryBad = true;
        }
      }

      const entryThrottleTiers = readOwnField(entry, 'throttleTierFrames');
      let entryThrottleValid =
        isSafePlainArray(entryThrottleTiers) && entryThrottleTiers.length === 4;
      if (entryThrottleValid) {
        const tierArr = entryThrottleTiers as readonly unknown[];
        for (let ti = 0; ti < 4; ti += 1) {
          if (!Object.prototype.hasOwnProperty.call(tierArr, ti)) {
            entryThrottleValid = false;
            break;
          }
          const tierVal = tierArr[ti];
          if (typeof tierVal !== 'number' || !Number.isSafeInteger(tierVal) || tierVal < 0) {
            entryThrottleValid = false;
            break;
          }
        }
      }
      if (!entryThrottleValid) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].throttleTierFrames=${formatSafeValue(entryThrottleTiers)} (must be dense 4-element tuple of non-negative safe integers)`,
        );
        entryBad = true;
        allTimelineThrottleTiersValid = false;
      } else {
        const tiers = entryThrottleTiers as readonly [number, number, number, number];
        const entryTierSum = tiers[0] + tiers[1] + tiers[2] + tiers[3];
        if (!Number.isSafeInteger(entryTierSum)) {
          pushEntryIssue(
            `${label}: gameplay.tideTimeline[${i}].throttleTierFrames sum=${entryTierSum} exceeds safe integer range`,
          );
          entryBad = true;
          allTimelineThrottleTiersValid = false;
        } else {
          if (validEntryCombatFrames !== null && entryTierSum > validEntryCombatFrames) {
            pushEntryIssue(
              `${label}: gameplay.tideTimeline[${i}].throttleTierFrames sum=${entryTierSum} exceeds combatFrames=${validEntryCombatFrames}`,
            );
            entryBad = true;
          }
          sumTimelineTierFrames[0] += tiers[0];
          sumTimelineTierFrames[1] += tiers[1];
          sumTimelineTierFrames[2] += tiers[2];
          sumTimelineTierFrames[3] += tiers[3];
        }
      }

      const entryPeak = readOwnField(entry, 'peakConcurrent');
      const validEntryPeak =
        typeof entryPeak === 'number' && Number.isSafeInteger(entryPeak) && entryPeak >= 0;
      if (!validEntryPeak) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].peakConcurrent=${formatSafeValue(entryPeak)} (must be finite non-negative safe integer)`,
        );
        entryBad = true;
      } else if (validEntryCombatFrames === 0 && entryPeak !== 0) {
        pushEntryIssue(
          `${label}: gameplay.tideTimeline[${i}].peakConcurrent=${entryPeak} (must be 0 when combatFrames=0)`,
        );
        entryBad = true;
      }

      if (entryTideValid && validEntryCombatFrames !== null) {
        const tideKey = String(entryTide);
        timelineCombatByTide.set(tideKey, validEntryCombatFrames);
        if (validEntryCombatFrames > 0) {
          activeTimelineTides += 1;
          if (enforcePerfByTideForTl && perfByTidePlainForTl) {
            if (!Object.prototype.hasOwnProperty.call(rawPerfByTide, tideKey)) {
              pushEntryIssue(
                `${label}: gameplay.tideTimeline[${i}] (tide=${entryTide}, combatFrames=${validEntryCombatFrames}) has no matching own tide entry in performance.perfByTide`,
              );
              entryBad = true;
            } else {
              const slice: unknown = rawPerfByTide[tideKey];
              if (isPlainObject(slice)) {
                const sliceCf = readOwnField(slice, 'combatFrames');
                if (isValidNonNegativeInt(sliceCf) && sliceCf !== validEntryCombatFrames) {
                  pushEntryIssue(
                    `${label}: gameplay.tideTimeline[${i}] (tide=${entryTide}).combatFrames=${validEntryCombatFrames} mismatches performance.perfByTide[${tideKey}].combatFrames=${sliceCf}`,
                  );
                  entryBad = true;
                }
                const slicePeak = readOwnField(slice, 'peakConcurrent');
                if (isValidNonNegativeInt(slicePeak) && validEntryPeak && entryPeak !== slicePeak) {
                  pushEntryIssue(
                    `${label}: gameplay.tideTimeline[${i}] (tide=${entryTide}).peakConcurrent=${entryPeak} mismatches performance.perfByTide[${tideKey}].peakConcurrent=${slicePeak}`,
                  );
                  entryBad = true;
                }
              }
            }
          }
        }
      }

      if (entryBad) {
        badTimelineEntryCount += 1;
      }
    }

    if (ownTideTimeline.length === 0) {
      // [R79-7a] browser-harness calls getOrCreateTideTimeline on every measured frame regardless of phase,
      // so measuredFrames > 0 always yields tideTimeline.length >= 1 (exact converse of measuredFrames=0 => length=0).
      if (validGameplayMeasuredFrames && rawGameplayMeasuredFrames > 0) {
        addIssue(`${label}: gameplay.tideTimeline is empty while gameplay.measuredFrames=${rawGameplayMeasuredFrames} > 0`);
      } else if (
        !validGameplayMeasuredFrames &&
        validPerfMeasuredFrames &&
        rawPerfMeasuredFrames > 0
      ) {
        addIssue(`${label}: gameplay.tideTimeline is empty while performance.measuredFrames=${rawPerfMeasuredFrames} > 0`);
      }
      if (validCombatFrames && ownCombatFrames > 0) {
        addIssue(`${label}: gameplay.tideTimeline is empty while gameplay.combatFrames=${ownCombatFrames}`);
      }
      if (validOverheatCountForTl && ownOverheatCountForTl > 0) {
        addIssue(`${label}: gameplay.tideTimeline is empty while gameplay.overheatCount=${ownOverheatCountForTl}`);
      }
      if (validRedlineFramesForTl && ownRedlineFramesForTl > 0) {
        addIssue(`${label}: gameplay.tideTimeline is empty while gameplay.redlineFrames=${ownRedlineFramesForTl}`);
      }
      if (validOverheatedFramesForTl && ownOverheatedFramesForTl > 0) {
        addIssue(`${label}: gameplay.tideTimeline is empty while gameplay.overheatedFrames=${ownOverheatedFramesForTl}`);
      }
      if (
        validThrottleTierFramesForTl &&
        (ownThrottleTierFramesForTl[0] > 0 ||
          ownThrottleTierFramesForTl[1] > 0 ||
          ownThrottleTierFramesForTl[2] > 0 ||
          ownThrottleTierFramesForTl[3] > 0)
      ) {
        addIssue(`${label}: gameplay.tideTimeline is empty while gameplay.throttleTierFrames=[${ownThrottleTierFramesForTl[0]},${ownThrottleTierFramesForTl[1]},${ownThrottleTierFramesForTl[2]},${ownThrottleTierFramesForTl[3]}] is non-zero`);
      }
      if (
        validGameplayMeasuredFrames &&
        rawGameplayMeasuredFrames > 0 &&
        validGameplayWarmupFrames &&
        rawGameplayWarmupFrames === 0 &&
        validKills &&
        ownKills > 0
      ) {
        addIssue(`${label}: gameplay.tideTimeline is empty while gameplay.kills=${ownKills} (warmupFrames=0, measuredFrames=${rawGameplayMeasuredFrames})`);
      }
    } else {
      if (validGameplayMeasuredFrames && rawGameplayMeasuredFrames === 0) {
        addIssue(`${label}: gameplay.tideTimeline.length=${ownTideTimeline.length} must be 0 when gameplay.measuredFrames=0`);
      }
      if (
        allTimelineOverheatsValid &&
        validOverheatCountForTl &&
        (!Number.isSafeInteger(sumTimelineOverheats) || sumTimelineOverheats !== ownOverheatCountForTl)
      ) {
        addIssue(`${label}: gameplay.tideTimeline overheatsInTide sum=${sumTimelineOverheats} mismatches gameplay.overheatCount=${ownOverheatCountForTl}`);
      }
      if (
        allTimelineCombatFramesValid &&
        validCombatFrames &&
        (!Number.isSafeInteger(sumTimelineCombatFrames) || sumTimelineCombatFrames !== ownCombatFrames)
      ) {
        addIssue(`${label}: gameplay.tideTimeline combatFrames sum=${sumTimelineCombatFrames} mismatches gameplay.combatFrames=${ownCombatFrames}`);
      }
      if (allTimelineKillsValid) {
        if (!Number.isSafeInteger(sumTimelineKills)) {
          addIssue(`${label}: gameplay.tideTimeline killsInTide sum=${sumTimelineKills} exceeds safe integer range`);
        } else if (validKills) {
          if (sumTimelineKills > ownKills) {
            addIssue(`${label}: gameplay.tideTimeline killsInTide sum=${sumTimelineKills} exceeds gameplay.kills=${ownKills}`);
          } else if (
            validGameplayWarmupFrames &&
            rawGameplayWarmupFrames === 0 &&
            effectiveMinTimelineTide === 1 &&
            sumTimelineKills !== ownKills
          ) {
            addIssue(`${label}: gameplay.tideTimeline killsInTide sum=${sumTimelineKills} mismatches gameplay.kills=${ownKills} (warmupFrames=0, startTide=1)`);
          }
        }
      }
      if (allTimelineRedlineValid) {
        if (!Number.isSafeInteger(sumTimelineRedlineFrames)) {
          addIssue(`${label}: gameplay.tideTimeline redlineFrames sum=${sumTimelineRedlineFrames} exceeds safe integer range`);
        } else if (validRedlineFramesForTl && sumTimelineRedlineFrames !== ownRedlineFramesForTl) {
          addIssue(`${label}: gameplay.tideTimeline redlineFrames sum=${sumTimelineRedlineFrames} mismatches gameplay.redlineFrames=${ownRedlineFramesForTl}`);
        }
      }
      if (allTimelineOverheatedValid) {
        if (!Number.isSafeInteger(sumTimelineOverheatedFrames)) {
          addIssue(`${label}: gameplay.tideTimeline overheatedFrames sum=${sumTimelineOverheatedFrames} exceeds safe integer range`);
        } else if (
          validOverheatedFramesForTl &&
          sumTimelineOverheatedFrames !== ownOverheatedFramesForTl
        ) {
          addIssue(`${label}: gameplay.tideTimeline overheatedFrames sum=${sumTimelineOverheatedFrames} mismatches gameplay.overheatedFrames=${ownOverheatedFramesForTl}`);
        }
      }
      if (allTimelineThrottleTiersValid) {
        for (let tier = 0; tier < 4; tier += 1) {
          const tierSum = sumTimelineTierFrames[tier]!;
          if (!Number.isSafeInteger(tierSum)) {
            addIssue(`${label}: gameplay.tideTimeline throttleTierFrames[${tier}] sum=${tierSum} exceeds safe integer range`);
          } else if (
            validThrottleTierFramesForTl &&
            tierSum !== ownThrottleTierFramesForTl[tier]
          ) {
            addIssue(`${label}: gameplay.tideTimeline throttleTierFrames[${tier}] sum=${tierSum} mismatches gameplay.throttleTierFrames[${tier}]=${ownThrottleTierFramesForTl[tier]}`);
          }
        }
      }
      const lastTimelineIdx = ownTideTimeline.length - 1;
      if (lastEntryValidTide !== null && validFinalTide && lastEntryValidTide < ownFinalTide) {
        addIssue(`${label}: gameplay.tideTimeline[${lastTimelineIdx}].tide=${lastEntryValidTide} mismatches gameplay.finalTide=${ownFinalTide}`);
      }
      if (lastEntryValidHpEnd !== null && validFinalHpForTl) {
        const terminalHpDiff = Math.abs(lastEntryValidHpEnd - ownFinalHpForTl);
        if (!Number.isFinite(terminalHpDiff) || roundMetric(terminalHpDiff, 6) > 0.02) {
          addIssue(`${label}: gameplay.tideTimeline[${lastTimelineIdx}].hpEnd=${lastEntryValidHpEnd} mismatches gameplay.finalHp=${ownFinalHpForTl} (tol=0.02)`);
        }
      }
    }

    if (allTimelineStructValid && enforcePerfByTideForTl && perfByTidePlainForTl) {
      const perfKeys = Object.keys(rawPerfByTide);
      let badReverseCount = 0;
      for (let pi = 0; pi < perfKeys.length && badReverseCount < maxTimelineErrorEntries; pi += 1) {
        const tideKey = perfKeys[pi]!;
        if (!/^[1-9]\d*$/.test(tideKey)) {
          continue;
        }
        const slice: unknown = rawPerfByTide[tideKey];
        if (!isPlainObject(slice)) {
          continue;
        }
        const sliceCf = readOwnField(slice, 'combatFrames');
        if (isValidNonNegativeInt(sliceCf) && sliceCf > 0) {
          const tlCf = timelineCombatByTide.get(tideKey);
          if (tlCf === undefined || tlCf === 0) {
            addIssue(`${label}: performance.perfByTide[${tideKey}] (combatFrames=${sliceCf}) has no matching active combat entry in gameplay.tideTimeline`);
            badReverseCount += 1;
          }
        }
      }
    }
  }
  const observedActiveTides = Math.max(activeTimelineTides, activePerfTideCount);
  const cappedFinalTide =
    validFinalTide ? Math.min(ownFinalTide, MAX_ENDLESS_TIDE_CAP) : null;
  const maxTidesUpper =
    observedActiveTides > 0
      ? cappedFinalTide !== null
        ? Math.min(observedActiveTides, cappedFinalTide)
        : observedActiveTides
      : (cappedFinalTide ?? 1);
  const ownUpgradesPickedCount = readOwnField(g, 'upgradesPickedCount');
  const boundedUpgradeDrops = isValidNonNegativeInt(ownUpgradesPickedCount)
    ? Math.min(ownUpgradesPickedCount, Math.max(1, maxTidesUpper) * 2, MAX_ENDLESS_TIDE_CAP * 2)
    : 0;
  const maxCombatRafDrops =
    ownMode === 'stress'
      ? 1 + maxRafPauseDrops
      : 3 * maxTidesUpper + boundedUpgradeDrops + maxRafPauseDrops;
  const maxExpectedCombatRafDtCount = validCombatFrames ? Math.max(0, ownCombatFrames - 1) : 0;
  const minExpectedCombatRafDtCount = validCombatFrames
    ? Math.max(0, ownCombatFrames - maxCombatRafDrops)
    : 0;
  const combatRafDtStats = ownCombatRafDtMs;
  const combatRafDtIssues = validateFrameWorkStats(
    combatRafDtStats,
    `${label}: performance.combatRafDtMs`,
    {
      requirePositiveCount: validCombatFrames && minExpectedCombatRafDtCount > 0,
      ...(validCombatFrames && ownCombatFrames === 0 ? { expectedCount: 0 } : {}),
    },
  );
  safeAppendAll(issues, combatRafDtIssues);
  const combatRafDtOwnCount = readOwnField(combatRafDtStats, 'count');
  if (validCombatFrames && ownCombatFrames > 0 && isValidNonNegativeInt(combatRafDtOwnCount)) {
    if (combatRafDtOwnCount > maxExpectedCombatRafDtCount) {
      addIssue(`${label}: performance.combatRafDtMs.count=${combatRafDtOwnCount} exceeds max expected ${maxExpectedCombatRafDtCount} (gameplay.combatFrames=${ownCombatFrames} - 1)`);
    } else if (combatRafDtOwnCount > 0 && combatRafDtOwnCount < minExpectedCombatRafDtCount) {
      addIssue(`${label}: performance.combatRafDtMs.count=${combatRafDtOwnCount} is below minimum expected ${minExpectedCombatRafDtCount} for combatFrames=${ownCombatFrames}`);
    }
  }

  // [R60-7.1 / R63-6] combatRafDtMs ⊆ rafDtMs subset bounds (count, min, max, weighted sum)
  if (
    isValidNonNegativeInt(rafDtOwnCount) &&
    isValidNonNegativeInt(combatRafDtOwnCount) &&
    combatRafDtOwnCount > rafDtOwnCount
  ) {
    addIssue(`${label}: performance.combatRafDtMs.count=${combatRafDtOwnCount} exceeds performance.rafDtMs.count=${rafDtOwnCount} (combatRafDtMs must be a subset of rafDtMs)`);
  }
  if (
    rafDtIssues.length === 0 &&
    combatRafDtIssues.length === 0 &&
    isPlainObject(rafDtStats) &&
    isPlainObject(combatRafDtStats)
  ) {
    const rafCount = readOwnField(rafDtStats, 'count');
    const cRafCount = readOwnField(combatRafDtStats, 'count');
    const rafMin = readOwnField(rafDtStats, 'min');
    const rafMax = readOwnField(rafDtStats, 'max');
    const rafAvg = readOwnField(rafDtStats, 'avg');
    const cRafMin = readOwnField(combatRafDtStats, 'min');
    const cRafMax = readOwnField(combatRafDtStats, 'max');
    const cRafAvg = readOwnField(combatRafDtStats, 'avg');
    if (
      typeof rafCount === 'number' &&
      typeof cRafCount === 'number' &&
      typeof rafMin === 'number' &&
      typeof rafMax === 'number' &&
      typeof rafAvg === 'number' &&
      typeof cRafMin === 'number' &&
      typeof cRafMax === 'number' &&
      typeof cRafAvg === 'number'
    ) {
      const RAF_SUBSET_TOL = 0.002;
      if (cRafCount === rafCount && cRafCount > 0) {
        if (Math.abs(cRafMin - rafMin) > RAF_SUBSET_TOL) {
          addIssue(`${label}: performance.combatRafDtMs.min=${cRafMin} mismatches performance.rafDtMs.min=${rafMin} when count=${cRafCount} is equal (tol=${RAF_SUBSET_TOL}ms)`);
        }
        if (Math.abs(cRafMax - rafMax) > RAF_SUBSET_TOL) {
          addIssue(`${label}: performance.combatRafDtMs.max=${cRafMax} mismatches performance.rafDtMs.max=${rafMax} when count=${cRafCount} is equal (tol=${RAF_SUBSET_TOL}ms)`);
        }
        if (Math.abs(cRafAvg - rafAvg) > RAF_SUBSET_TOL) {
          addIssue(`${label}: performance.combatRafDtMs.avg=${cRafAvg} mismatches performance.rafDtMs.avg=${rafAvg} when count=${cRafCount} is equal (tol=${RAF_SUBSET_TOL}ms)`);
        }
      } else if (cRafCount > 0 && cRafCount < rafCount) {
        if (cRafMin < rafMin - RAF_SUBSET_TOL) {
          addIssue(`${label}: performance.combatRafDtMs.min=${cRafMin} is below performance.rafDtMs.min=${rafMin} (tol=${RAF_SUBSET_TOL}ms; combatRafDtMs must be a subset of rafDtMs)`);
        }
        if (cRafMax > rafMax + RAF_SUBSET_TOL) {
          addIssue(`${label}: performance.combatRafDtMs.max=${cRafMax} exceeds performance.rafDtMs.max=${rafMax} (tol=${RAF_SUBSET_TOL}ms; combatRafDtMs must be a subset of rafDtMs)`);
        }
        const cRafSum = cRafCount * cRafAvg;
        const rafSum = rafCount * rafAvg;
        const rafSumTol = Math.max(0.05, rafCount * 0.002);
        const rafUpperSum = rafSum + rafSumTol;
        if (
          !Number.isFinite(cRafSum) ||
          !Number.isFinite(rafSum) ||
          !Number.isFinite(rafSumTol) ||
          !Number.isFinite(rafUpperSum)
        ) {
          addIssue(`${label}: performance.combatRafDtMs subset-sum overflowed against performance.rafDtMs (cRafCount=${cRafCount}, cRafAvg=${cRafAvg}, rafCount=${rafCount}, rafAvg=${rafAvg})`);
        } else if (cRafSum > rafUpperSum) {
          addIssue(`${label}: performance.combatRafDtMs total interval count*avg=${roundMetric(cRafSum, 3)}ms exceeds performance.rafDtMs count*avg=${roundMetric(rafSum, 3)}ms (tol=${roundMetric(rafSumTol, 3)}ms; combatRafDtMs must be a subset of rafDtMs)`);
        }
      }
    }
  }

  // [R60-7.2] Physical lower bound: total JS/WebGL frame work cannot exceed measured wall duration (fail-closed on overflow)
  const checkWorkSumWallBound = (
    workStats: PercentileStats | null | undefined,
    workIssues: readonly string[],
    workName: string,
    wallMs: number,
    wallName: string,
  ): void => {
    if (workIssues.length !== 0 || !isPlainObject(workStats)) {
      return;
    }
    const count = readOwnField(workStats, 'count');
    const avg = readOwnField(workStats, 'avg');
    if (typeof count !== 'number' || typeof avg !== 'number' || count <= 0) {
      return;
    }
    const totalWorkMs = count * avg;
    const tolMs = count * 0.001 + 2.0;
    const upperBoundMs = wallMs + tolMs;
    if (
      !Number.isFinite(totalWorkMs) ||
      !Number.isFinite(tolMs) ||
      !Number.isFinite(upperBoundMs)
    ) {
      addIssue(`${label}: performance.${workName} total work count*avg overflowed against performance.${wallName}=${wallMs} (count=${count}, avg=${avg})`);
    } else if (totalWorkMs > upperBoundMs) {
      addIssue(`${label}: performance.${workName} total work count*avg=${roundMetric(totalWorkMs, 3)}ms exceeds performance.${wallName}=${wallMs}ms (tol=${roundMetric(tolMs, 3)}ms)`);
    }
  };
  if (validWallDuration) {
    checkWorkSumWallBound(ownFrameWorkMs, frameWorkIssues, 'frameWorkMs', ownWallDurationMs, 'wallDurationMs');
  }
  if (validCombatWallDuration) {
    checkWorkSumWallBound(
      ownCombatFrameWorkMs,
      combatFrameWorkIssues,
      'combatFrameWorkMs',
      ownCombatWallDurationMs,
      'combatWallDurationMs',
    );
  }

  // [R63-6] Physical wall-duration upper bound: sum of pause-excluded inter-frame rAF intervals cannot exceed wallDurationMs
  const checkRafSumWallBound = (
    rafStats: PercentileStats | null | undefined,
    rIssues: readonly string[],
    rafName: string,
    wallMs: number,
    wallName: string,
  ): void => {
    if (rIssues.length !== 0 || !isPlainObject(rafStats)) {
      return;
    }
    const count = readOwnField(rafStats, 'count');
    const avg = readOwnField(rafStats, 'avg');
    if (typeof count !== 'number' || typeof avg !== 'number' || count <= 0) {
      return;
    }
    const totalRafMs = count * avg;
    const tolMs = count * 0.002 + 5.0;
    const upperBoundMs = wallMs + tolMs;
    if (
      !Number.isFinite(totalRafMs) ||
      !Number.isFinite(tolMs) ||
      !Number.isFinite(upperBoundMs)
    ) {
      addIssue(`${label}: performance.${rafName} total interval count*avg overflowed against performance.${wallName}=${wallMs} (count=${count}, avg=${avg})`);
    } else if (totalRafMs > upperBoundMs) {
      addIssue(`${label}: performance.${rafName} total interval count*avg=${roundMetric(totalRafMs, 3)}ms exceeds performance.${wallName}=${wallMs}ms (tol=${roundMetric(tolMs, 3)}ms)`);
    }
  };
  if (validWallDuration) {
    checkRafSumWallBound(rafDtStats, rafDtIssues, 'rafDtMs', ownWallDurationMs, 'wallDurationMs');
  }
  if (validCombatWallDuration) {
    checkRafSumWallBound(
      combatRafDtStats,
      combatRafDtIssues,
      'combatRafDtMs',
      ownCombatWallDurationMs,
      'combatWallDurationMs',
    );
  }

  // [R60-7.3] Physical ordering: max inter-frame rAF interval cannot be strictly shorter than min single-frame work
  const RAF_WORK_ORDER_TOL = 0.05;
  const checkRafMaxVsWorkMin = (
    rafStats: PercentileStats | null | undefined,
    rIssues: readonly string[],
    rafName: string,
    workStats: PercentileStats | null | undefined,
    wIssues: readonly string[],
    workName: string,
  ): void => {
    if (
      rIssues.length !== 0 ||
      wIssues.length !== 0 ||
      !isPlainObject(rafStats) ||
      !isPlainObject(workStats)
    ) {
      return;
    }
    const rafCount = readOwnField(rafStats, 'count');
    const workCount = readOwnField(workStats, 'count');
    const rafMax = readOwnField(rafStats, 'max');
    const workMin = readOwnField(workStats, 'min');
    if (
      typeof rafCount === 'number' &&
      rafCount > 0 &&
      typeof workCount === 'number' &&
      workCount > 0 &&
      typeof rafMax === 'number' &&
      typeof workMin === 'number' &&
      rafMax + RAF_WORK_ORDER_TOL < workMin
    ) {
      addIssue(`${label}: performance.${rafName}.max=${rafMax}ms (+ ${RAF_WORK_ORDER_TOL}ms tol) is strictly below performance.${workName}.min=${workMin}ms`);
    }
  };
  checkRafMaxVsWorkMin(rafDtStats, rafDtIssues, 'rafDtMs', ownFrameWorkMs, frameWorkIssues, 'frameWorkMs');
  checkRafMaxVsWorkMin(
    combatRafDtStats,
    combatRafDtIssues,
    'combatRafDtMs',
    ownCombatFrameWorkMs,
    combatFrameWorkIssues,
    'combatFrameWorkMs',
  );

  // [R73-2] Shared tide-domain bounds check for gameplay.peakConcurrentByTide & performance.perfByTide keys
  const checkTideMapKeyRange = (mapPath: string, tideKey: string): void => {
    const tideNum = Number(tideKey);
    if (!Number.isSafeInteger(tideNum) || tideNum > MAX_ENDLESS_TIDE_CAP) {
      addIssue(`${label}: ${mapPath} key "${tideKey}" is out of range (must be safe integer in [1, ${MAX_ENDLESS_TIDE_CAP}])`);
    } else if (maxAllowedRunTide !== null && tideNum > maxAllowedRunTide) {
      addIssue(`${label}: ${mapPath} key "${tideKey}" exceeds max allowed tide ${maxAllowedRunTide} (finalTide=${ownFinalTide}, startTide=${formatSafeValue(ownStartTide ?? null)})`);
    } else if (validEffectiveStartTide && tideNum < rawEffectiveStartTide) {
      addIssue(`${label}: ${mapPath} key "${tideKey}" is below effective startTide=${rawEffectiveStartTide}`);
    }
  };

  const ownPeakConcurrentByTide = readOwnField(g, 'peakConcurrentByTide');
  const hasValidPeakConcurrentMap = isPlainObject(ownPeakConcurrentByTide);
  if (!hasValidPeakConcurrentMap) {
    addIssue(`${label}: gameplay.peakConcurrentByTide must be a plain object (got ${formatSafeValue(ownPeakConcurrentByTide)})`);
  } else {
    // [R68-4 / R73-2] Reverse full-key validation of gameplay.peakConcurrentByTide (canonical tide keys,
    // safe-integer & run-tide domain bounds, non-negative integer values, and own-property membership in performance.perfByTide)
    const peakKeys = Object.keys(ownPeakConcurrentByTide);
    const perfByTideIsPlain = isPlainObject(rawPerfByTide);
    for (let pi = 0; pi < peakKeys.length; pi += 1) {
      const peakKey = peakKeys[pi]!;
      const peakVal: unknown = ownPeakConcurrentByTide[peakKey];
      const validPeakKey = /^[1-9]\d*$/.test(peakKey);
      if (!validPeakKey) {
        addIssue(`${label}: gameplay.peakConcurrentByTide key "${peakKey}" is invalid (must be canonical positive-integer string /^[1-9]\\d*$/)`);
      } else {
        checkTideMapKeyRange('gameplay.peakConcurrentByTide', peakKey);
      }
      if (!isValidNonNegativeInt(peakVal)) {
        addIssue(`${label}: gameplay.peakConcurrentByTide[${peakKey}]=${formatSafeValue(peakVal)} (must be finite non-negative integer)`);
      }
      if (
        validPeakKey &&
        perfByTideIsPlain &&
        !Object.prototype.hasOwnProperty.call(rawPerfByTide, peakKey)
      ) {
        addIssue(`${label}: gameplay.peakConcurrentByTide[${peakKey}]=${formatSafeValue(peakVal)} has no matching own tide entry in performance.perfByTide`);
      }
    }
  }
  if (!isPlainObject(rawPerfByTide)) {
    addIssue(`${label}: performance.perfByTide must be a plain object (got ${formatSafeValue(rawPerfByTide)})`);
  } else {
    const tideKeys = Object.keys(rawPerfByTide);
    const readValidTopWork = (
      stats: PercentileStats | null | undefined,
      statIssues: readonly string[],
    ): { readonly count: number; readonly min: number; readonly avg: number; readonly max: number } | null => {
      if (statIssues.length !== 0 || !isPlainObject(stats)) {
        return null;
      }
      const count = readOwnField(stats, 'count');
      const min = readOwnField(stats, 'min');
      const avg = readOwnField(stats, 'avg');
      const max = readOwnField(stats, 'max');
      if (
        typeof count === 'number' &&
        typeof min === 'number' &&
        typeof avg === 'number' &&
        typeof max === 'number'
      ) {
        return { count, min, avg, max };
      }
      return null;
    };
    const topCfw = readValidTopWork(ownCombatFrameWorkMs, combatFrameWorkIssues);
    const topSim = readValidTopWork(ownSimActiveCombatFrameWorkMs, simActiveFrameWorkIssues);
    const PERF_TIDE_BOUND_TOL = 0.002;
    let sumCombatFrames = 0;
    let sumSimActiveCombatFrames = 0;
    let sumSliceFwWeighted = 0;
    let sumSliceSimFwWeighted = 0;
    let allSliceCountsValid = true;
    let allSimActiveCountsValid = true;
    let allSliceFwValid = true;
    let allSliceSimFwValid = true;
    for (let ti = 0; ti < tideKeys.length; ti += 1) {
      const tideKey = tideKeys[ti]!;
      if (!/^[1-9]\d*$/.test(tideKey)) {
        addIssue(`${label}: performance.perfByTide key "${tideKey}" is invalid (must be canonical positive-integer string /^[1-9]\\d*$/)`);
      } else {
        checkTideMapKeyRange('performance.perfByTide', tideKey);
      }
      const slice: unknown = rawPerfByTide[tideKey];
      if (!isPlainObject(slice)) {
        addIssue(`${label}: performance.perfByTide[${tideKey}] must be a plain object (got ${formatSafeValue(slice)})`);
        allSliceCountsValid = false;
        allSimActiveCountsValid = false;
        allSliceFwValid = false;
        allSliceSimFwValid = false;
        continue;
      }
      const readSliceOwn = (key: string): unknown =>
        Object.prototype.hasOwnProperty.call(slice, key) ? slice[key] : undefined;
      const sliceCombatFrames = readSliceOwn('combatFrames');
      const validSliceCombatFrames = isValidNonNegativeInt(sliceCombatFrames);
      if (!validSliceCombatFrames) {
        addIssue(`${label}: performance.perfByTide[${tideKey}].combatFrames=${formatSafeValue(sliceCombatFrames)} (must be finite positive integer >= 1)`);
        allSliceCountsValid = false;
      } else {
        sumCombatFrames += sliceCombatFrames;
        // [R77-3] Ban zero-combat ghost slices (buildPerfByTide only emits slices with combatFrames >= 1)
        if (sliceCombatFrames < 1) {
          addIssue(`${label}: performance.perfByTide[${tideKey}].combatFrames=0 (must be >= 1; zero-combat perfByTide slices are forbidden)`);
        }
      }
      const rawSliceFw = readSliceOwn('frameWorkMs') as PercentileStats | null | undefined;
      const sliceFwIssues = validateFrameWorkStats(
        rawSliceFw,
        `${label}: performance.perfByTide[${tideKey}].frameWorkMs`,
        {
          requirePositiveCount: validSliceCombatFrames && sliceCombatFrames > 0,
          ...(validSliceCombatFrames ? { expectedCount: sliceCombatFrames } : {}),
        },
      );
      safeAppendAll(issues, sliceFwIssues);
      // [R64-9] Cross-check slice.frameWorkMs against top-level combatFrameWorkMs bounds & weighted sum
      if (validSliceCombatFrames && sliceFwIssues.length === 0 && isPlainObject(rawSliceFw)) {
        const sliceFwMin = readOwnField(rawSliceFw, 'min');
        const sliceFwMax = readOwnField(rawSliceFw, 'max');
        const sliceFwAvg = readOwnField(rawSliceFw, 'avg');
        if (
          typeof sliceFwMin === 'number' &&
          typeof sliceFwMax === 'number' &&
          typeof sliceFwAvg === 'number'
        ) {
          sumSliceFwWeighted += sliceCombatFrames * sliceFwAvg;
          if (sliceCombatFrames > 0 && topCfw !== null && topCfw.count > 0) {
            if (sliceFwMin < topCfw.min - PERF_TIDE_BOUND_TOL) {
              addIssue(`${label}: performance.perfByTide[${tideKey}].frameWorkMs.min=${sliceFwMin} is below performance.combatFrameWorkMs.min=${topCfw.min} (tol=${PERF_TIDE_BOUND_TOL}ms)`);
            }
            if (sliceFwMax > topCfw.max + PERF_TIDE_BOUND_TOL) {
              addIssue(`${label}: performance.perfByTide[${tideKey}].frameWorkMs.max=${sliceFwMax} exceeds performance.combatFrameWorkMs.max=${topCfw.max} (tol=${PERF_TIDE_BOUND_TOL}ms)`);
            }
          }
        } else {
          allSliceFwValid = false;
        }
      } else {
        allSliceFwValid = false;
      }
      const slicePeakConcurrent = readSliceOwn('peakConcurrent');
      if (!isValidNonNegativeInt(slicePeakConcurrent)) {
        addIssue(`${label}: performance.perfByTide[${tideKey}].peakConcurrent=${formatSafeValue(slicePeakConcurrent)} (must be finite non-negative integer)`);
      } else if (hasValidPeakConcurrentMap) {
        // [R64-9] Cross-check per-tide peakConcurrent against gameplay.peakConcurrentByTide[t]
        if (Object.prototype.hasOwnProperty.call(ownPeakConcurrentByTide, tideKey)) {
          const gameplayTidePeak = ownPeakConcurrentByTide[tideKey];
          if (!isValidNonNegativeInt(gameplayTidePeak) || slicePeakConcurrent !== gameplayTidePeak) {
            addIssue(`${label}: performance.perfByTide[${tideKey}].peakConcurrent=${slicePeakConcurrent} mismatches gameplay.peakConcurrentByTide[${tideKey}]=${formatSafeValue(gameplayTidePeak)}`);
          }
        } else if (slicePeakConcurrent > 0) {
          addIssue(`${label}: performance.perfByTide[${tideKey}].peakConcurrent=${slicePeakConcurrent} is missing from gameplay.peakConcurrentByTide`);
        }
      }
      const sliceSimActiveFrames = readSliceOwn('simActiveCombatFrames');
      const validSliceSimActiveFrames = isValidNonNegativeInt(sliceSimActiveFrames);
      if (!validSliceSimActiveFrames) {
        addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveCombatFrames=${formatSafeValue(sliceSimActiveFrames)} (must be finite non-negative integer)`);
        allSimActiveCountsValid = false;
      } else {
        sumSimActiveCombatFrames += sliceSimActiveFrames;
        if (validSliceCombatFrames && sliceSimActiveFrames > sliceCombatFrames) {
          addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveCombatFrames=${sliceSimActiveFrames} exceeds combatFrames=${sliceCombatFrames}`);
        } else if (
          validSliceCombatFrames &&
          ((validOwnHitstopFrozen && hitstopFrozen === 0) || ownNoHitstop === true) &&
          sliceSimActiveFrames !== sliceCombatFrames
        ) {
          // [R77-2] Zero hitstop (hitstopFrozenFrames === 0 or noHitstop === true) allows zero frozen slack in any slice
          const zeroHitstopReason =
            ownNoHitstop === true && validOwnHitstopFrozen && hitstopFrozen === 0
              ? 'hitstopFrozenFrames=0 (noHitstop=true)'
              : ownNoHitstop === true
                ? 'noHitstop=true'
                : 'hitstopFrozenFrames=0';
          addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveCombatFrames=${sliceSimActiveFrames} must equal combatFrames=${sliceCombatFrames} when ${zeroHitstopReason}`);
        }
      }
      const rawSliceSimActiveFw = readSliceOwn('simActiveFrameWorkMs') as
        | PercentileStats
        | null
        | undefined;
      const sliceSimActiveFwIssues = validateFrameWorkStats(
        rawSliceSimActiveFw,
        `${label}: performance.perfByTide[${tideKey}].simActiveFrameWorkMs`,
        {
          requirePositiveCount: validSliceSimActiveFrames && sliceSimActiveFrames > 0,
          ...(validSliceSimActiveFrames ? { expectedCount: sliceSimActiveFrames } : {}),
        },
      );
      safeAppendAll(issues, sliceSimActiveFwIssues);
      // [R64-9] Cross-check slice.simActiveFrameWorkMs against top-level simActiveCombatFrameWorkMs bounds & weighted sum
      if (
        validSliceSimActiveFrames &&
        sliceSimActiveFwIssues.length === 0 &&
        isPlainObject(rawSliceSimActiveFw)
      ) {
        const sliceSimMin = readOwnField(rawSliceSimActiveFw, 'min');
        const sliceSimMax = readOwnField(rawSliceSimActiveFw, 'max');
        const sliceSimAvg = readOwnField(rawSliceSimActiveFw, 'avg');
        if (
          typeof sliceSimMin === 'number' &&
          typeof sliceSimMax === 'number' &&
          typeof sliceSimAvg === 'number'
        ) {
          sumSliceSimFwWeighted += sliceSimActiveFrames * sliceSimAvg;
          if (sliceSimActiveFrames > 0 && topSim !== null && topSim.count > 0) {
            if (sliceSimMin < topSim.min - PERF_TIDE_BOUND_TOL) {
              addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveFrameWorkMs.min=${sliceSimMin} is below performance.simActiveCombatFrameWorkMs.min=${topSim.min} (tol=${PERF_TIDE_BOUND_TOL}ms)`);
            }
            if (sliceSimMax > topSim.max + PERF_TIDE_BOUND_TOL) {
              addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveFrameWorkMs.max=${sliceSimMax} exceeds performance.simActiveCombatFrameWorkMs.max=${topSim.max} (tol=${PERF_TIDE_BOUND_TOL}ms)`);
            }
          }
        } else {
          allSliceSimFwValid = false;
        }
      } else {
        allSliceSimFwValid = false;
      }
      if (
        validSliceCombatFrames &&
        validSliceSimActiveFrames &&
        sliceSimActiveFrames === sliceCombatFrames &&
        sliceCombatFrames > 0 &&
        sliceFwIssues.length === 0 &&
        sliceSimActiveFwIssues.length === 0 &&
        rawSliceFw !== null &&
        rawSliceFw !== undefined &&
        rawSliceSimActiveFw !== null &&
        rawSliceSimActiveFw !== undefined
      ) {
        const SLICE_PARITY_EPS = 1e-9;
        const mismatched: string[] = [];
        if (rawSliceSimActiveFw.count !== rawSliceFw.count) {
          safeAppendArray(mismatched, `count(${rawSliceSimActiveFw.count} vs ${rawSliceFw.count})`);
        }
        const parityFields: readonly (Exclude<keyof PercentileStats, 'count'>)[] = [
          'min',
          'avg',
          'p50',
          'p95',
          'p99',
          'max',
        ];
        for (let fi = 0; fi < parityFields.length; fi += 1) {
          const k = parityFields[fi]!;
          if (Math.abs(rawSliceSimActiveFw[k] - rawSliceFw[k]) > SLICE_PARITY_EPS) {
            safeAppendArray(mismatched, `${k}(${rawSliceSimActiveFw[k]} vs ${rawSliceFw[k]})`);
          }
        }
        if (mismatched.length > 0) {
          addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveFrameWorkMs must equal frameWorkMs when simActiveCombatFrames===combatFrames (${mismatched.join(', ')})`);
        }
      } else if (
        validSliceCombatFrames &&
        validSliceSimActiveFrames &&
        sliceSimActiveFrames > 0 &&
        sliceSimActiveFrames < sliceCombatFrames &&
        sliceFwIssues.length === 0 &&
        sliceSimActiveFwIssues.length === 0 &&
        rawSliceFw !== null &&
        rawSliceFw !== undefined &&
        rawSliceSimActiveFw !== null &&
        rawSliceSimActiveFw !== undefined
      ) {
        const SLICE_SUBSET_EPS = 1e-6;
        if (rawSliceSimActiveFw.min < rawSliceFw.min - SLICE_SUBSET_EPS) {
          addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveFrameWorkMs.min=${rawSliceSimActiveFw.min} is below frameWorkMs.min=${rawSliceFw.min}`);
        }
        if (rawSliceSimActiveFw.max > rawSliceFw.max + SLICE_SUBSET_EPS) {
          addIssue(`${label}: performance.perfByTide[${tideKey}].simActiveFrameWorkMs.max=${rawSliceSimActiveFw.max} exceeds frameWorkMs.max=${rawSliceFw.max}`);
        }
        checkSimActiveSubsetSumBounds(
          rawSliceFw,
          rawSliceSimActiveFw,
          sliceCombatFrames - sliceSimActiveFrames,
          label,
          `performance.perfByTide[${tideKey}].simActiveFrameWorkMs`,
          `perfByTide[${tideKey}].frameWorkMs`,
          'sliceFrozenFrames',
          issues,
        );
      }
    }
    if (optEnforcePerfByTideSum && validCombatFrames) {
      if (tideKeys.length === 0) {
        if (ownCombatFrames > 0) {
          addIssue(`${label}: performance.perfByTide is empty while gameplay.combatFrames=${ownCombatFrames}`);
        }
      } else {
        if (allSliceCountsValid) {
          if (!Number.isFinite(sumCombatFrames) || Math.abs(sumCombatFrames - ownCombatFrames) > 2) {
            addIssue(`${label}: performance.perfByTide combatFrames sum=${sumCombatFrames} mismatches gameplay.combatFrames=${ownCombatFrames} (|diff| > 2)`);
          } else if (allSliceFwValid && topCfw !== null && topCfw.count > 0 && Math.abs(sumCombatFrames - topCfw.count) <= 2) {
            const expectedTopFwSum = topCfw.count * topCfw.avg;
            const fwCountDiff = Math.abs(sumCombatFrames - topCfw.count);
            const fwWeightedTol = Math.max(
              0.05,
              (sumCombatFrames + topCfw.count) * 0.0005 + fwCountDiff * topCfw.max + 0.01,
            );
            if (
              !Number.isFinite(sumSliceFwWeighted) ||
              !Number.isFinite(expectedTopFwSum) ||
              !Number.isFinite(fwWeightedTol)
            ) {
              addIssue(`${label}: performance.perfByTide weighted frameWorkMs sum overflowed against performance.combatFrameWorkMs`);
            } else if (Math.abs(sumSliceFwWeighted - expectedTopFwSum) > fwWeightedTol) {
              addIssue(`${label}: performance.perfByTide weighted frameWorkMs sum=${roundMetric(sumSliceFwWeighted, 3)}ms mismatches performance.combatFrameWorkMs count*avg=${roundMetric(expectedTopFwSum, 3)}ms (tol=${roundMetric(fwWeightedTol, 3)}ms)`);
            }
          }
        }
        if (allSimActiveCountsValid && validOwnHitstopFrozen) {
          const expectedSimActiveFrames = Math.max(0, ownCombatFrames - hitstopFrozen);
          if (
            !Number.isFinite(sumSimActiveCombatFrames) ||
            Math.abs(sumSimActiveCombatFrames - expectedSimActiveFrames) > 2
          ) {
            addIssue(`${label}: performance.perfByTide simActiveCombatFrames sum=${sumSimActiveCombatFrames} mismatches expected combatFrames - hitstopFrozenFrames=${expectedSimActiveFrames} (${ownCombatFrames} - ${hitstopFrozen}, |diff| > 2)`);
          } else if (
            allSliceSimFwValid &&
            topSim !== null &&
            topSim.count > 0 &&
            Math.abs(sumSimActiveCombatFrames - topSim.count) <= 2
          ) {
            const expectedTopSimSum = topSim.count * topSim.avg;
            const simCountDiff = Math.abs(sumSimActiveCombatFrames - topSim.count);
            const simWeightedTol = Math.max(
              0.05,
              (sumSimActiveCombatFrames + topSim.count) * 0.0005 + simCountDiff * topSim.max + 0.01,
            );
            if (
              !Number.isFinite(sumSliceSimFwWeighted) ||
              !Number.isFinite(expectedTopSimSum) ||
              !Number.isFinite(simWeightedTol)
            ) {
              addIssue(`${label}: performance.perfByTide weighted simActiveFrameWorkMs sum overflowed against performance.simActiveCombatFrameWorkMs`);
            } else if (Math.abs(sumSliceSimFwWeighted - expectedTopSimSum) > simWeightedTol) {
              addIssue(`${label}: performance.perfByTide weighted simActiveFrameWorkMs sum=${roundMetric(sumSliceSimFwWeighted, 3)}ms mismatches performance.simActiveCombatFrameWorkMs count*avg=${roundMetric(expectedTopSimSum, 3)}ms (tol=${roundMetric(simWeightedTol, 3)}ms)`);
            }
          }
        }
      }
    }
  }

  // [R52-4d / R52-B R2 NB-1 / R60-8 / R64-8 / R65-6 / R68-2] Complete heap evidence chain validation
  const rawCdpJsHeapUsedMb: unknown = readOwnField(p, 'cdpJsHeapUsedMb');
  const rawCdpJsHeapTotalMb: unknown = readOwnField(p, 'cdpJsHeapTotalMb');
  const hasValidCdpHeapUsed =
    typeof rawCdpJsHeapUsedMb === 'number' &&
    Number.isFinite(rawCdpJsHeapUsedMb) &&
    rawCdpJsHeapUsedMb >= 0;
  const hasValidCdpHeapTotal =
    typeof rawCdpJsHeapTotalMb === 'number' &&
    Number.isFinite(rawCdpJsHeapTotalMb) &&
    rawCdpJsHeapTotalMb >= 0;
  if (rawCdpJsHeapUsedMb !== null && !hasValidCdpHeapUsed) {
    addIssue(`${label}: performance.cdpJsHeapUsedMb=${formatSafeValue(rawCdpJsHeapUsedMb)} (must be finite non-negative number or null)`);
  }
  if (rawCdpJsHeapTotalMb !== null && !hasValidCdpHeapTotal) {
    addIssue(`${label}: performance.cdpJsHeapTotalMb=${formatSafeValue(rawCdpJsHeapTotalMb)} (must be finite non-negative number or null)`);
  }
  if (
    hasValidCdpHeapUsed &&
    hasValidCdpHeapTotal &&
    roundMetric(rawCdpJsHeapUsedMb - rawCdpJsHeapTotalMb, 6) > 0.05
  ) {
    addIssue(`${label}: performance.cdpJsHeapUsedMb=${rawCdpJsHeapUsedMb} exceeds performance.cdpJsHeapTotalMb=${rawCdpJsHeapTotalMb} (tol=0.05MB)`);
  }

  const postGcStart: unknown = readOwnField(p, 'cdpPostGcStartMb');
  const postGcEnd: unknown = readOwnField(p, 'cdpPostGcEndMb');
  const retainedDelta: unknown = readOwnField(p, 'cdpRetainedDeltaMb');
  const hasValidStart =
    typeof postGcStart === 'number' && Number.isFinite(postGcStart) && postGcStart >= 0;
  const hasValidEnd =
    typeof postGcEnd === 'number' && Number.isFinite(postGcEnd) && postGcEnd >= 0;
  const hasFiniteDelta = typeof retainedDelta === 'number' && Number.isFinite(retainedDelta);
  if (postGcStart !== null && postGcStart !== undefined && !hasValidStart) {
    addIssue(`${label}: performance.cdpPostGcStartMb=${formatSafeValue(postGcStart)} (must be finite non-negative number or null)`);
  }
  if (postGcEnd !== null && postGcEnd !== undefined && !hasValidEnd) {
    addIssue(`${label}: performance.cdpPostGcEndMb=${formatSafeValue(postGcEnd)} (must be finite non-negative number or null)`);
  }
  if (retainedDelta !== null && retainedDelta !== undefined && !hasFiniteDelta) {
    addIssue(`${label}: performance.cdpRetainedDeltaMb=${formatSafeValue(retainedDelta)} (must be finite number or null)`);
  } else if (hasValidStart && hasValidEnd) {
    if (!hasFiniteDelta) {
      addIssue(`${label}: performance.cdpRetainedDeltaMb=${formatSafeValue(retainedDelta)} is missing while cdpPostGcStartMb=${postGcStart} and cdpPostGcEndMb=${postGcEnd} are finite`);
    } else {
      const expectedDelta = postGcEnd - postGcStart;
      if (Math.abs(retainedDelta - expectedDelta) > 0.05) {
        addIssue(`${label}: performance.cdpRetainedDeltaMb=${retainedDelta} mismatches cdpPostGcEndMb - cdpPostGcStartMb=${roundMetric(expectedDelta, 3)} (${postGcEnd} - ${postGcStart}, |diff| > 0.05)`);
      }
    }
  } else if (
    hasFiniteDelta &&
    (postGcStart === null ||
      postGcStart === undefined ||
      postGcEnd === null ||
      postGcEnd === undefined)
  ) {
    addIssue(`${label}: performance.cdpRetainedDeltaMb=${retainedDelta} must be null when cdpPostGcStartMb=${formatSafeValue(postGcStart)} or cdpPostGcEndMb=${formatSafeValue(postGcEnd)} is missing`);
  }

  const postGcStartFrame: unknown = readOwnField(p, 'cdpPostGcStartFrame');
  const postGcEndFrame: unknown = readOwnField(p, 'cdpPostGcEndFrame');
  let validStartFrame: number | null = null;
  let validEndFrame: number | null = null;
  if (postGcStartFrame !== null && postGcStartFrame !== undefined) {
    if (
      typeof postGcStartFrame !== 'number' ||
      !Number.isSafeInteger(postGcStartFrame) ||
      postGcStartFrame < 0
    ) {
      addIssue(`${label}: performance.cdpPostGcStartFrame=${formatSafeValue(postGcStartFrame)} (must be finite non-negative integer or null)`);
    } else {
      validStartFrame = postGcStartFrame;
      if (validGameplayRenderedFrames && postGcStartFrame > rawGameplayRenderedFrames) {
        addIssue(`${label}: performance.cdpPostGcStartFrame=${postGcStartFrame} exceeds gameplay.renderedFrames=${rawGameplayRenderedFrames}`);
      }
      if (postGcStart === null || postGcStart === undefined) {
        addIssue(`${label}: performance.cdpPostGcStartFrame=${postGcStartFrame} must be null when cdpPostGcStartMb=${formatSafeValue(postGcStart)} is missing`);
      }
    }
  } else if (hasValidStart) {
    addIssue(`${label}: performance.cdpPostGcStartFrame=${formatSafeValue(postGcStartFrame)} is missing while cdpPostGcStartMb=${postGcStart} is finite`);
  }
  if (postGcEndFrame !== null && postGcEndFrame !== undefined) {
    if (
      typeof postGcEndFrame !== 'number' ||
      !Number.isSafeInteger(postGcEndFrame) ||
      postGcEndFrame < 0
    ) {
      addIssue(`${label}: performance.cdpPostGcEndFrame=${formatSafeValue(postGcEndFrame)} (must be finite non-negative integer or null)`);
    } else {
      validEndFrame = postGcEndFrame;
      if (validGameplayRenderedFrames && postGcEndFrame > rawGameplayRenderedFrames) {
        addIssue(`${label}: performance.cdpPostGcEndFrame=${postGcEndFrame} exceeds gameplay.renderedFrames=${rawGameplayRenderedFrames}`);
      }
      if (postGcEnd === null || postGcEnd === undefined) {
        addIssue(`${label}: performance.cdpPostGcEndFrame=${postGcEndFrame} must be null when cdpPostGcEndMb=${formatSafeValue(postGcEnd)} is missing`);
      }
    }
  } else if (hasValidEnd) {
    addIssue(`${label}: performance.cdpPostGcEndFrame=${formatSafeValue(postGcEndFrame)} is missing while cdpPostGcEndMb=${postGcEnd} is finite`);
  }
  if (validStartFrame !== null && validEndFrame !== null && validStartFrame > validEndFrame) {
    addIssue(`${label}: performance.cdpPostGcStartFrame=${validStartFrame} exceeds performance.cdpPostGcEndFrame=${validEndFrame}`);
  }

  // [R71-1 / R74-2] Validate R68-1 post-hydration steady-state CDP heap fields (backward-compatible when all 4 absent)
  const hasOwnSteadyMb = hasOwnField(p, 'cdpPostGcSteadyStartMb');
  const hasOwnSteadyFrame = hasOwnField(p, 'cdpPostGcSteadyStartFrame');
  const hasOwnLazyDelta = hasOwnField(p, 'cdpLazyHydrationDeltaMb');
  const hasOwnSteadyDelta = hasOwnField(p, 'cdpSteadyRetainedDeltaMb');
  const rawSteadyMb: unknown = readOwnField(p, 'cdpPostGcSteadyStartMb');
  const rawSteadyFrame: unknown = readOwnField(p, 'cdpPostGcSteadyStartFrame');
  const rawLazyDelta: unknown = readOwnField(p, 'cdpLazyHydrationDeltaMb');
  const rawSteadyDelta: unknown = readOwnField(p, 'cdpSteadyRetainedDeltaMb');
  const steadyPresentMb = hasOwnSteadyMb && rawSteadyMb !== undefined;
  const steadyPresentFrame = hasOwnSteadyFrame && rawSteadyFrame !== undefined;
  const steadyPresentLazyDelta = hasOwnLazyDelta && rawLazyDelta !== undefined;
  const steadyPresentSteadyDelta = hasOwnSteadyDelta && rawSteadyDelta !== undefined;
  const hasSteadyHeapFields =
    steadyPresentMb || steadyPresentFrame || steadyPresentLazyDelta || steadyPresentSteadyDelta;
  if (hasSteadyHeapFields) {
    if (!steadyPresentMb) {
      addIssue(`${label}: performance.cdpPostGcSteadyStartMb is missing (all 4 R68-1 steady-heap fields must be own properties when any is present)`);
    }
    if (!steadyPresentFrame) {
      addIssue(`${label}: performance.cdpPostGcSteadyStartFrame is missing (all 4 R68-1 steady-heap fields must be own properties when any is present)`);
    }
    if (!steadyPresentLazyDelta) {
      addIssue(`${label}: performance.cdpLazyHydrationDeltaMb is missing (all 4 R68-1 steady-heap fields must be own properties when any is present)`);
    }
    if (!steadyPresentSteadyDelta) {
      addIssue(`${label}: performance.cdpSteadyRetainedDeltaMb is missing (all 4 R68-1 steady-heap fields must be own properties when any is present)`);
    }

    const steadyMustBeNullReason =
      ownMode === 'stress'
        ? 'mode=stress'
        : ownMode === 'normal' && validFinalTide && ownFinalTide <= effectiveStartTideForRaf
          ? `mode=normal with finalTide=${ownFinalTide} <= effectiveStartTide=${effectiveStartTideForRaf}`
          : ownMode === 'normal' && validGameplayMeasuredFrames && rawGameplayMeasuredFrames === 0
            ? 'mode=normal with gameplay.measuredFrames=0'
            : ownMode === 'normal' && validCombatFrames && ownCombatFrames === 0
              ? 'mode=normal with gameplay.combatFrames=0'
              : null;

    if (steadyMustBeNullReason !== null) {
      if (steadyPresentMb && rawSteadyMb !== null) {
        addIssue(`${label}: performance.cdpPostGcSteadyStartMb=${formatSafeValue(rawSteadyMb)} (must be null for ${steadyMustBeNullReason})`);
      }
      if (steadyPresentFrame && rawSteadyFrame !== null) {
        addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${formatSafeValue(rawSteadyFrame)} (must be null for ${steadyMustBeNullReason})`);
      }
      if (steadyPresentLazyDelta && rawLazyDelta !== null) {
        addIssue(`${label}: performance.cdpLazyHydrationDeltaMb=${formatSafeValue(rawLazyDelta)} (must be null for ${steadyMustBeNullReason})`);
      }
      if (steadyPresentSteadyDelta && rawSteadyDelta !== null) {
        addIssue(`${label}: performance.cdpSteadyRetainedDeltaMb=${formatSafeValue(rawSteadyDelta)} (must be null for ${steadyMustBeNullReason})`);
      }
    } else if (steadyPresentMb && rawSteadyMb === null) {
      if (steadyPresentFrame && rawSteadyFrame !== null) {
        addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${formatSafeValue(rawSteadyFrame)} must be null when cdpPostGcSteadyStartMb=null`);
      }
      if (steadyPresentLazyDelta && rawLazyDelta !== null) {
        addIssue(`${label}: performance.cdpLazyHydrationDeltaMb=${formatSafeValue(rawLazyDelta)} must be null when cdpPostGcSteadyStartMb=null`);
      }
      if (steadyPresentSteadyDelta && rawSteadyDelta !== null) {
        addIssue(`${label}: performance.cdpSteadyRetainedDeltaMb=${formatSafeValue(rawSteadyDelta)} must be null when cdpPostGcSteadyStartMb=null`);
      }
    } else if (steadyPresentMb) {
      const hasValidSteadyMb =
        typeof rawSteadyMb === 'number' && Number.isFinite(rawSteadyMb) && rawSteadyMb >= 0;
      if (!hasValidSteadyMb) {
        addIssue(`${label}: performance.cdpPostGcSteadyStartMb=${formatSafeValue(rawSteadyMb)} (must be finite non-negative number or null)`);
      }
      if (steadyPresentFrame) {
        if (
          typeof rawSteadyFrame !== 'number' ||
          !Number.isSafeInteger(rawSteadyFrame) ||
          rawSteadyFrame < 1
        ) {
          addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${formatSafeValue(rawSteadyFrame)} (must be positive safe integer while cdpPostGcSteadyStartMb=${formatSafeValue(rawSteadyMb)} is non-null)`);
        } else {
          if (validGameplayWarmupFrames && rawSteadyFrame <= rawGameplayWarmupFrames) {
            addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${rawSteadyFrame} must be strictly greater than gameplay.warmupFrames=${rawGameplayWarmupFrames}`);
          }
          if (validGameplayWarmupFrames && validGameplayMeasuredFrames) {
            const measuredEndFrame = rawGameplayWarmupFrames + rawGameplayMeasuredFrames;
            if (!Number.isSafeInteger(measuredEndFrame) || rawSteadyFrame > measuredEndFrame) {
              addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${rawSteadyFrame} exceeds measured end frame ${measuredEndFrame} (warmupFrames=${rawGameplayWarmupFrames} + measuredFrames=${rawGameplayMeasuredFrames})`);
            }
          }
          if (validGameplayRenderedFrames && rawSteadyFrame > rawGameplayRenderedFrames) {
            addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${rawSteadyFrame} exceeds gameplay.renderedFrames=${rawGameplayRenderedFrames}`);
          }
          if (validStartFrame !== null && rawSteadyFrame <= validStartFrame) {
            addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${rawSteadyFrame} must be strictly greater than cdpPostGcStartFrame=${validStartFrame}`);
          }
          if (validEndFrame !== null && rawSteadyFrame > validEndFrame) {
            addIssue(`${label}: performance.cdpPostGcSteadyStartFrame=${rawSteadyFrame} exceeds cdpPostGcEndFrame=${validEndFrame}`);
          }
        }
      }
      const hasFiniteLazyDelta =
        typeof rawLazyDelta === 'number' && Number.isFinite(rawLazyDelta);
      if (steadyPresentLazyDelta) {
        if (rawLazyDelta !== null && !hasFiniteLazyDelta) {
          addIssue(`${label}: performance.cdpLazyHydrationDeltaMb=${formatSafeValue(rawLazyDelta)} (must be finite number or null)`);
        } else if (hasValidSteadyMb && hasValidStart) {
          if (!hasFiniteLazyDelta) {
            addIssue(`${label}: performance.cdpLazyHydrationDeltaMb=${formatSafeValue(rawLazyDelta)} is missing while cdpPostGcStartMb=${postGcStart} and cdpPostGcSteadyStartMb=${rawSteadyMb} are finite`);
          } else {
            const expectedLazyDelta = rawSteadyMb - postGcStart;
            const lazyDiff = Math.abs(rawLazyDelta - expectedLazyDelta);
            if (
              !Number.isFinite(expectedLazyDelta) ||
              !Number.isFinite(lazyDiff) ||
              roundMetric(lazyDiff, 6) > 0.05
            ) {
              addIssue(`${label}: performance.cdpLazyHydrationDeltaMb=${rawLazyDelta} mismatches cdpPostGcSteadyStartMb - cdpPostGcStartMb=${roundMetric(expectedLazyDelta, 3)} (${rawSteadyMb} - ${postGcStart}, |diff| > 0.05)`);
            }
          }
        } else if (hasFiniteLazyDelta && (postGcStart === null || postGcStart === undefined)) {
          addIssue(`${label}: performance.cdpLazyHydrationDeltaMb=${rawLazyDelta} must be null when cdpPostGcStartMb=${formatSafeValue(postGcStart)} is missing`);
        }
      }
      const hasFiniteSteadyDelta =
        typeof rawSteadyDelta === 'number' && Number.isFinite(rawSteadyDelta);
      if (steadyPresentSteadyDelta) {
        if (rawSteadyDelta !== null && !hasFiniteSteadyDelta) {
          addIssue(`${label}: performance.cdpSteadyRetainedDeltaMb=${formatSafeValue(rawSteadyDelta)} (must be finite number or null)`);
        } else if (hasValidSteadyMb && hasValidEnd) {
          if (!hasFiniteSteadyDelta) {
            addIssue(`${label}: performance.cdpSteadyRetainedDeltaMb=${formatSafeValue(rawSteadyDelta)} is missing while cdpPostGcSteadyStartMb=${rawSteadyMb} and cdpPostGcEndMb=${postGcEnd} are finite`);
          } else {
            const expectedSteadyDelta = postGcEnd - rawSteadyMb;
            const steadyDiff = Math.abs(rawSteadyDelta - expectedSteadyDelta);
            if (
              !Number.isFinite(expectedSteadyDelta) ||
              !Number.isFinite(steadyDiff) ||
              roundMetric(steadyDiff, 6) > 0.05
            ) {
              addIssue(`${label}: performance.cdpSteadyRetainedDeltaMb=${rawSteadyDelta} mismatches cdpPostGcEndMb - cdpPostGcSteadyStartMb=${roundMetric(expectedSteadyDelta, 3)} (${postGcEnd} - ${rawSteadyMb}, |diff| > 0.05)`);
            }
          }
        } else if (hasFiniteSteadyDelta && (postGcEnd === null || postGcEnd === undefined)) {
          addIssue(`${label}: performance.cdpSteadyRetainedDeltaMb=${rawSteadyDelta} must be null when cdpPostGcEndMb=${formatSafeValue(postGcEnd)} is missing`);
        }
      }
    }
  }

  const validateHeapTimelineArray = (
    rawTimeline: unknown,
    fieldName: string,
    opts?: {
      readonly requireTide?: boolean;
      readonly strictAscendingFrames?: boolean;
      readonly warmupFrames?: number | null;
      readonly measuredFrames?: number | null;
    },
  ): {
    readonly isArray: boolean;
    readonly valid: boolean;
    readonly length: number;
    readonly points: readonly { readonly frame: number; readonly usedMb: number }[];
  } => {
    if (!isSafePlainArray(rawTimeline)) {
      addIssue(`${label}: performance.${fieldName} must be an array (got ${formatSafeValue(rawTimeline)})`);
      return { isArray: false, valid: false, length: 0, points: [] };
    }
    const requireTide = readOwnField(opts, 'requireTide') === true;
    const strictAscendingFrames = readOwnField(opts, 'strictAscendingFrames') === true;
    const rawBoundedWarmup = readOwnField(opts, 'warmupFrames');
    const boundedWarmup =
      typeof rawBoundedWarmup === 'number' &&
      Number.isSafeInteger(rawBoundedWarmup) &&
      rawBoundedWarmup >= 0
        ? rawBoundedWarmup
        : null;
    const rawBoundedMeasured = readOwnField(opts, 'measuredFrames');
    const boundedMeasured =
      typeof rawBoundedMeasured === 'number' &&
      Number.isSafeInteger(rawBoundedMeasured) &&
      rawBoundedMeasured >= 0
        ? rawBoundedMeasured
        : null;
    const points: Array<{ readonly frame: number; readonly usedMb: number }> = [];
    let prevFrame: number | null = null;
    let prevTide: number | null = null;
    const effectiveMinTide = validEffectiveStartTide ? rawEffectiveStartTide : 1;
    for (let hi = 0; hi < rawTimeline.length; hi += 1) {
      if (!Object.prototype.hasOwnProperty.call(rawTimeline, hi)) {
        addIssue(`${label}: performance.${fieldName}[${hi}] is a sparse hole`);
        return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
      }
      const entry: unknown = rawTimeline[hi];
      if (!isPlainObject(entry)) {
        addIssue(`${label}: performance.${fieldName}[${hi}] must be a plain object (got ${formatSafeValue(entry)})`);
        return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
      }
      const frame = readOwnField(entry, 'frame');
      if (typeof frame !== 'number' || !Number.isSafeInteger(frame) || frame < 0) {
        addIssue(`${label}: performance.${fieldName}[${hi}].frame=${formatSafeValue(frame)} (must be finite non-negative safe integer)`);
        return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
      }
      if (validGameplayRenderedFrames && frame > rawGameplayRenderedFrames) {
        addIssue(`${label}: performance.${fieldName}[${hi}].frame=${frame} exceeds gameplay.renderedFrames=${rawGameplayRenderedFrames}`);
        return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
      }
      // [R77-4] performance.heapTimeline is only recorded on measured frames strictly in [warmupFrames + 1, warmupFrames + measuredFrames]
      if (boundedWarmup !== null) {
        if (frame <= boundedWarmup) {
          const minMeasuredHeapFrame = Number.isSafeInteger(boundedWarmup + 1)
            ? String(boundedWarmup + 1)
            : `${boundedWarmup}+1`;
          addIssue(`${label}: performance.${fieldName}[${hi}].frame=${frame} is below measured heap start frame ${minMeasuredHeapFrame} (warmupFrames=${boundedWarmup})`);
          return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
        }
        if (boundedMeasured !== null) {
          const maxMeasuredHeapFrame = boundedWarmup + boundedMeasured;
          if (!Number.isSafeInteger(maxMeasuredHeapFrame)) {
            addIssue(`${label}: performance.${fieldName}[${hi}].frame=${frame} cannot be bounded because warmupFrames(${boundedWarmup}) + measuredFrames(${boundedMeasured}) exceeds safe integer range`);
            return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
          }
          if (frame > maxMeasuredHeapFrame) {
            addIssue(`${label}: performance.${fieldName}[${hi}].frame=${frame} exceeds warmupFrames(${boundedWarmup}) + measuredFrames(${boundedMeasured}) = ${maxMeasuredHeapFrame}`);
            return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
          }
        }
      }
      if (prevFrame !== null) {
        if (strictAscendingFrames && frame <= prevFrame) {
          addIssue(`${label}: performance.${fieldName}[${hi}].frame=${frame} is not strictly ascending (previous=${prevFrame})`);
          return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
        }
        if (!strictAscendingFrames && frame < prevFrame) {
          addIssue(`${label}: performance.${fieldName}[${hi}].frame=${frame} is not monotonic non-decreasing (previous=${prevFrame})`);
          return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
        }
      }
      if (requireTide || Object.prototype.hasOwnProperty.call(entry, 'tide')) {
        const tide = readOwnField(entry, 'tide');
        if (
          typeof tide !== 'number' ||
          !Number.isSafeInteger(tide) ||
          tide < 1 ||
          tide > MAX_ENDLESS_TIDE_CAP
        ) {
          addIssue(`${label}: performance.${fieldName}[${hi}].tide=${formatSafeValue(tide)} (must be positive safe integer in [1, ${MAX_ENDLESS_TIDE_CAP}])`);
          return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
        }
        if (tide < effectiveMinTide) {
          addIssue(`${label}: performance.${fieldName}[${hi}].tide=${tide} is below effective startTide=${effectiveMinTide}`);
          return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
        }
        if (maxAllowedRunTide !== null && tide > maxAllowedRunTide) {
          addIssue(`${label}: performance.${fieldName}[${hi}].tide=${tide} exceeds max allowed tide ${maxAllowedRunTide} (finalTide=${ownFinalTide}, startTide=${formatSafeValue(ownStartTide ?? null)})`);
          return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
        }
        if (prevTide !== null && tide < prevTide) {
          addIssue(`${label}: performance.${fieldName}[${hi}].tide=${tide} is not monotonic non-decreasing (previous=${prevTide})`);
          return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
        }
        prevTide = tide;
      }
      const usedMb = readOwnField(entry, 'usedMb');
      if (typeof usedMb !== 'number' || !Number.isFinite(usedMb) || usedMb < 0) {
        addIssue(`${label}: performance.${fieldName}[${hi}].usedMb=${formatSafeValue(usedMb)} (must be finite non-negative number)`);
        return { isArray: true, valid: false, length: rawTimeline.length, points: [] };
      }
      prevFrame = frame;
      safeAppendArray(points, { frame, usedMb });
    }
    return { isArray: true, valid: true, length: rawTimeline.length, points };
  };

  const heapBoundWarmupFrames =
    validPerfWarmupFrames && Number.isSafeInteger(rawPerfWarmupFrames)
      ? rawPerfWarmupFrames
      : validGameplayWarmupFrames && Number.isSafeInteger(rawGameplayWarmupFrames)
        ? rawGameplayWarmupFrames
        : null;
  const heapBoundMeasuredFrames =
    validPerfMeasuredFrames && Number.isSafeInteger(rawPerfMeasuredFrames)
      ? rawPerfMeasuredFrames
      : validGameplayMeasuredFrames && Number.isSafeInteger(rawGameplayMeasuredFrames)
        ? rawGameplayMeasuredFrames
        : null;
  const heapTlResult = validateHeapTimelineArray(readOwnField(p, 'heapTimeline'), 'heapTimeline', {
    requireTide: false,
    strictAscendingFrames: true,
    warmupFrames: heapBoundWarmupFrames,
    measuredFrames: heapBoundMeasuredFrames,
  });

  // [R73-3] Validate performance.heapSamplesMb & performance.heapPeakMb (own properties, dense non-negative array,
  // parity with heapTimeline, null iff empty, and peak parity with max(heapSamplesMb) & heapSummary.peakMb)
  const rawHeapSamplesMb: unknown = readOwnField(p, 'heapSamplesMb');
  const rawHeapPeakMb: unknown = readOwnField(p, 'heapPeakMb');
  let heapSamplesValid = false;
  let heapSamplesLen = 0;
  let computedHeapSamplesPeak: number | null = null;
  if (!isSafePlainArray(rawHeapSamplesMb)) {
    addIssue(`${label}: performance.heapSamplesMb must be an array (got ${formatSafeValue(rawHeapSamplesMb)})`);
  } else {
    heapSamplesLen = rawHeapSamplesMb.length;
    let allSamplesValid = true;
    for (let si = 0; si < heapSamplesLen; si += 1) {
      if (!Object.prototype.hasOwnProperty.call(rawHeapSamplesMb, si)) {
        addIssue(`${label}: performance.heapSamplesMb[${si}] is a sparse hole`);
        allSamplesValid = false;
        break;
      }
      const sample: unknown = rawHeapSamplesMb[si];
      if (typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0) {
        addIssue(`${label}: performance.heapSamplesMb[${si}]=${formatSafeValue(sample)} (must be finite non-negative number)`);
        allSamplesValid = false;
        break;
      }
      if (computedHeapSamplesPeak === null || sample > computedHeapSamplesPeak) {
        computedHeapSamplesPeak = sample;
      }
    }
    heapSamplesValid = allSamplesValid;
    if (heapSamplesValid && heapTlResult.valid) {
      if (heapSamplesLen !== heapTlResult.points.length) {
        addIssue(`${label}: performance.heapSamplesMb.length=${heapSamplesLen} mismatches performance.heapTimeline.length=${heapTlResult.points.length}`);
      } else {
        for (let si = 0; si < heapSamplesLen; si += 1) {
          const sample = rawHeapSamplesMb[si] as number;
          const tlUsedMb = heapTlResult.points[si]!.usedMb;
          if (roundMetric(Math.abs(sample - tlUsedMb), 6) > 0.01) {
            addIssue(`${label}: performance.heapSamplesMb[${si}]=${sample} mismatches performance.heapTimeline[${si}].usedMb=${tlUsedMb} (tol=0.01MB)`);
            break;
          }
        }
      }
    }
  }
  const hasValidHeapPeakNum =
    typeof rawHeapPeakMb === 'number' && Number.isFinite(rawHeapPeakMb) && rawHeapPeakMb >= 0;
  if (rawHeapPeakMb !== null && !hasValidHeapPeakNum) {
    addIssue(`${label}: performance.heapPeakMb=${formatSafeValue(rawHeapPeakMb)} (must be finite non-negative number or null)`);
  } else if (heapSamplesValid) {
    if (heapSamplesLen === 0) {
      if (rawHeapPeakMb !== null) {
        addIssue(`${label}: performance.heapPeakMb=${rawHeapPeakMb} (must be null when performance.heapSamplesMb is empty)`);
      }
    } else if (rawHeapPeakMb === null) {
      addIssue(`${label}: performance.heapPeakMb=null (must be finite non-negative number matching max(performance.heapSamplesMb)=${computedHeapSamplesPeak} when heapSamplesMb is non-empty)`);
    } else if (
      hasValidHeapPeakNum &&
      computedHeapSamplesPeak !== null &&
      roundMetric(Math.abs(rawHeapPeakMb - computedHeapSamplesPeak), 6) > 0.01
    ) {
      addIssue(`${label}: performance.heapPeakMb=${rawHeapPeakMb} mismatches max(performance.heapSamplesMb)=${computedHeapSamplesPeak} (tol=0.01MB)`);
    }
  }

  const cdpHeapTlResult = validateHeapTimelineArray(
    readOwnField(p, 'cdpHeapTimeline'),
    'cdpHeapTimeline',
    { requireTide: true },
  );

  // [R68-2 / R70-2 / R74-4] Cross-check cdpHeapTimeline cardinality, duplicate-frame ban & endpoints against post-GC start/end baselines (#320 R65-1)
  if (cdpHeapTlResult.valid) {
    const cdpPts = cdpHeapTlResult.points;
    const startMissing = postGcStart === null || postGcStart === undefined;
    const endMissing = postGcEnd === null || postGcEnd === undefined;
    const sameValidStartEndFrame =
      validStartFrame !== null && validEndFrame !== null && validStartFrame === validEndFrame;
    if (startMissing && endMissing) {
      if (cdpPts.length !== 0) {
        addIssue(`${label}: performance.cdpHeapTimeline.length=${cdpPts.length} (must be 0 when both cdpPostGcStartMb and cdpPostGcEndMb are null/missing)`);
      }
    } else if (hasValidStart && endMissing) {
      if (cdpPts.length !== 1) {
        addIssue(`${label}: performance.cdpHeapTimeline.length=${cdpPts.length} (must be 1 when only cdpPostGcStartMb=${postGcStart} is finite and cdpPostGcEndMb=${formatSafeValue(postGcEnd)} is missing)`);
      }
    } else if (hasValidEnd && startMissing) {
      if (cdpPts.length !== 1) {
        addIssue(`${label}: performance.cdpHeapTimeline.length=${cdpPts.length} (must be 1 when only cdpPostGcEndMb=${postGcEnd} is finite and cdpPostGcStartMb=${formatSafeValue(postGcStart)} is missing)`);
      }
    } else if (hasValidStart && hasValidEnd) {
      const minExpectedCdpPts = sameValidStartEndFrame ? 1 : 2;
      if (cdpPts.length < minExpectedCdpPts) {
        addIssue(`${label}: performance.cdpHeapTimeline.length=${cdpPts.length} (must be >= ${minExpectedCdpPts} when both cdpPostGcStartMb=${postGcStart} and cdpPostGcEndMb=${postGcEnd} are finite)`);
      }
      if (cdpPts.length > 2 && (sameValidStartEndFrame || hasSteadyHeapFields)) {
        addIssue(`${label}: performance.cdpHeapTimeline.length=${cdpPts.length} (must be <= 2 ${sameValidStartEndFrame ? `when cdpPostGcStartFrame === cdpPostGcEndFrame === ${validStartFrame}` : 'when R68-1 steady-heap fields are present'})`);
      }
    }
    if (!(cdpPts.length === 2 && sameValidStartEndFrame)) {
      for (let ci = 1; ci < cdpPts.length; ci += 1) {
        if (cdpPts[ci]!.frame === cdpPts[ci - 1]!.frame) {
          addIssue(`${label}: performance.cdpHeapTimeline[${ci}].frame=${cdpPts[ci]!.frame} duplicates performance.cdpHeapTimeline[${ci - 1}].frame=${cdpPts[ci - 1]!.frame} (duplicate frames are only allowed for 2-point same-frame start/end baselines)`);
          break;
        }
      }
    }
    if (hasValidStart && validStartFrame !== null) {
      if (cdpPts.length === 0) {
        addIssue(`${label}: performance.cdpHeapTimeline is empty while cdpPostGcStartMb=${postGcStart} at cdpPostGcStartFrame=${validStartFrame} is finite`);
      } else {
        const firstPt = cdpPts[0]!;
        if (
          firstPt.frame !== validStartFrame ||
          roundMetric(Math.abs(firstPt.usedMb - postGcStart), 6) > 0.05
        ) {
          addIssue(`${label}: performance.cdpHeapTimeline[0]=(frame=${firstPt.frame}, usedMb=${firstPt.usedMb}) mismatches cdpPostGcStart=(frame=${validStartFrame}, usedMb=${postGcStart}, tol=0.05MB)`);
        }
      }
    }
    if (hasValidEnd && validEndFrame !== null) {
      if (cdpPts.length === 0) {
        addIssue(`${label}: performance.cdpHeapTimeline is empty while cdpPostGcEndMb=${postGcEnd} at cdpPostGcEndFrame=${validEndFrame} is finite`);
      } else {
        const lastPt = cdpPts[cdpPts.length - 1]!;
        if (
          lastPt.frame !== validEndFrame ||
          roundMetric(Math.abs(lastPt.usedMb - postGcEnd), 6) > 0.05
        ) {
          addIssue(`${label}: performance.cdpHeapTimeline[${cdpPts.length - 1}]=(frame=${lastPt.frame}, usedMb=${lastPt.usedMb}) mismatches cdpPostGcEnd=(frame=${validEndFrame}, usedMb=${postGcEnd}, tol=0.05MB)`);
        }
      }
    }
  }

  const ownHeapSummarySource = readOwnField(p, 'heapSummarySource');
  const validHeapSummarySource =
    ownHeapSummarySource === 'performance_memory' ||
    ownHeapSummarySource === 'cdp_timeline' ||
    ownHeapSummarySource === 'none';
  let expectedHeapSummarySource: HeapSummarySource | null = null;
  if (!validHeapSummarySource) {
    addIssue(`${label}: performance.heapSummarySource=${formatSafeValue(ownHeapSummarySource)} (must be performance_memory, cdp_timeline, or none)`);
  } else if (heapTlResult.isArray && cdpHeapTlResult.isArray) {
    expectedHeapSummarySource =
      heapTlResult.length > 0
        ? 'performance_memory'
        : cdpHeapTlResult.length > 0
          ? 'cdp_timeline'
          : 'none';
    if (ownHeapSummarySource !== expectedHeapSummarySource) {
      addIssue(`${label}: performance.heapSummarySource=${ownHeapSummarySource} mismatches timeline sources (expected ${expectedHeapSummarySource} for heapTimeline.length=${heapTlResult.length}, cdpHeapTimeline.length=${cdpHeapTlResult.length})`);
    }
  }

  const validateHeapSummaryField = (
    rawSummary: unknown,
    fieldName: string,
    expectedPoints: readonly { readonly frame: number; readonly usedMb: number }[],
    canRecompute: boolean,
  ): { readonly valid: boolean; readonly peakMb: number | null } => {
    if (!isPlainObject(rawSummary)) {
      addIssue(`${label}: performance.${fieldName} must be a plain object (got ${formatSafeValue(rawSummary)})`);
      return { valid: false, peakMb: null };
    }
    const startMb = readOwnField(rawSummary, 'startMb');
    const peakMb = readOwnField(rawSummary, 'peakMb');
    const endMb = readOwnField(rawSummary, 'endMb');
    const slopeMb = readOwnField(rawSummary, 'slopeMbPer1kFrames');
    const isNullOrNonNeg = (v: unknown): v is number | null =>
      v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
    const isNullOrFinite = (v: unknown): v is number | null =>
      v === null || (typeof v === 'number' && Number.isFinite(v));

    let structValid = true;
    if (!isNullOrNonNeg(startMb)) {
      addIssue(`${label}: performance.${fieldName}.startMb=${formatSafeValue(startMb)} (must be finite non-negative number or null)`);
      structValid = false;
    }
    if (!isNullOrNonNeg(peakMb)) {
      addIssue(`${label}: performance.${fieldName}.peakMb=${formatSafeValue(peakMb)} (must be finite non-negative number or null)`);
      structValid = false;
    }
    if (!isNullOrNonNeg(endMb)) {
      addIssue(`${label}: performance.${fieldName}.endMb=${formatSafeValue(endMb)} (must be finite non-negative number or null)`);
      structValid = false;
    }
    if (!isNullOrFinite(slopeMb)) {
      addIssue(`${label}: performance.${fieldName}.slopeMbPer1kFrames=${formatSafeValue(slopeMb)} (must be finite number or null)`);
      structValid = false;
    }
    if (!structValid) {
      return { valid: false, peakMb: null };
    }
    const s = startMb as number | null;
    const pk = peakMb as number | null;
    const e = endMb as number | null;
    const sl = slopeMb as number | null;
    const allNull = s === null && pk === null && e === null;
    const allNonNull = s !== null && pk !== null && e !== null;
    if (!allNull && !allNonNull) {
      addIssue(`${label}: performance.${fieldName} cannot mix null and non-null startMb/peakMb/endMb (startMb=${formatSafeValue(s)}, peakMb=${formatSafeValue(pk)}, endMb=${formatSafeValue(e)})`);
      return { valid: false, peakMb: null };
    }
    if (allNull && sl !== null) {
      addIssue(`${label}: performance.${fieldName}.slopeMbPer1kFrames=${sl} must be null when startMb/peakMb/endMb are null`);
      return { valid: false, peakMb: null };
    }
    if (allNonNull && pk < Math.max(s, e)) {
      addIssue(`${label}: performance.${fieldName}.peakMb=${pk} is below max(startMb=${s}, endMb=${e})`);
      return { valid: false, peakMb: null };
    }
    if (!canRecompute) {
      return { valid: true, peakMb: pk };
    }
    const expected = computeHeapSummary(expectedPoints);
    const HEAP_SUMMARY_TOL = 0.02;
    if (expected.startMb === null || expected.peakMb === null || expected.endMb === null) {
      if (!allNull || sl !== null) {
        addIssue(`${label}: performance.${fieldName} must be all-null when source timeline is empty (got startMb=${formatSafeValue(s)}, peakMb=${formatSafeValue(pk)}, endMb=${formatSafeValue(e)}, slope=${formatSafeValue(sl)})`);
        return { valid: false, peakMb: null };
      }
      return { valid: true, peakMb: null };
    }
    if (!allNonNull) {
      addIssue(`${label}: performance.${fieldName} is null while source timeline has ${expectedPoints.length} sample(s) (expected startMb=${expected.startMb}, peakMb=${expected.peakMb}, endMb=${expected.endMb})`);
      return { valid: false, peakMb: null };
    }
    let recomputeValid = true;
    if (
      Math.abs(s - expected.startMb) > HEAP_SUMMARY_TOL ||
      Math.abs(pk - expected.peakMb) > HEAP_SUMMARY_TOL ||
      Math.abs(e - expected.endMb) > HEAP_SUMMARY_TOL
    ) {
      addIssue(`${label}: performance.${fieldName} (start=${s}, peak=${pk}, end=${e}) mismatches recomputed computeHeapSummary (start=${expected.startMb}, peak=${expected.peakMb}, end=${expected.endMb}, tol=${HEAP_SUMMARY_TOL}MB)`);
      recomputeValid = false;
    }
    if (expected.slopeMbPer1kFrames === null) {
      if (sl !== null) {
        addIssue(`${label}: performance.${fieldName}.slopeMbPer1kFrames=${sl} must be null (recomputed slope is null)`);
        recomputeValid = false;
      }
    } else if (sl === null || Math.abs(sl - expected.slopeMbPer1kFrames) > HEAP_SUMMARY_TOL) {
      addIssue(`${label}: performance.${fieldName}.slopeMbPer1kFrames=${formatSafeValue(sl)} mismatches recomputed ${expected.slopeMbPer1kFrames} (tol=${HEAP_SUMMARY_TOL}MB)`);
      recomputeValid = false;
    }
    return { valid: recomputeValid, peakMb: pk };
  };

  const heapSummarySourceAligned =
    validHeapSummarySource &&
    expectedHeapSummarySource !== null &&
    ownHeapSummarySource === expectedHeapSummarySource;
  const heapSummaryPoints =
    expectedHeapSummarySource === 'performance_memory'
      ? heapTlResult.points
      : expectedHeapSummarySource === 'cdp_timeline'
        ? cdpHeapTlResult.points
        : [];
  const canRecomputeHeapSummary =
    heapSummarySourceAligned &&
    (expectedHeapSummarySource === 'performance_memory'
      ? heapTlResult.valid
      : expectedHeapSummarySource === 'cdp_timeline'
        ? cdpHeapTlResult.valid
        : heapTlResult.valid && cdpHeapTlResult.valid);
  const heapSummaryCheck = validateHeapSummaryField(
    readOwnField(p, 'heapSummary'),
    'heapSummary',
    heapSummaryPoints,
    canRecomputeHeapSummary,
  );
  if (ownHeapSummarySource === 'performance_memory' && heapSummaryCheck.valid) {
    if (
      hasValidHeapPeakNum &&
      heapSummaryCheck.peakMb !== null &&
      roundMetric(Math.abs(rawHeapPeakMb - heapSummaryCheck.peakMb), 6) > 0.01
    ) {
      addIssue(`${label}: performance.heapPeakMb=${rawHeapPeakMb} mismatches performance.heapSummary.peakMb=${heapSummaryCheck.peakMb} (heapSummarySource=performance_memory, tol=0.01MB)`);
    } else if (hasValidHeapPeakNum && heapSummaryCheck.peakMb === null) {
      addIssue(`${label}: performance.heapPeakMb=${rawHeapPeakMb} mismatches performance.heapSummary.peakMb=null (heapSummarySource=performance_memory)`);
    } else if (rawHeapPeakMb === null && heapSummaryCheck.peakMb !== null) {
      addIssue(`${label}: performance.heapPeakMb=null mismatches performance.heapSummary.peakMb=${heapSummaryCheck.peakMb} (heapSummarySource=performance_memory)`);
    }
  }
  validateHeapSummaryField(
    readOwnField(p, 'cdpHeapSummary'),
    'cdpHeapSummary',
    cdpHeapTlResult.points,
    cdpHeapTlResult.valid,
  );

  // [R87-5] Core single-run gameplay & report fields hoisted into shared provenance validator
  const ownRequestedSeed = readOwnField(g, 'requestedSeed');
  const ownSeed = readOwnField(g, 'seed');
  if (!isUint32Seed(ownRequestedSeed) || !isUint32Seed(ownSeed) || ownSeed !== ownRequestedSeed) {
    addIssue(`${label}: gameplay.seed=${formatSafeValue(ownSeed)} (must be uint32 integer in [0, 4294967295] and equal requestedSeed=${formatSafeValue(ownRequestedSeed)})`);
  }
  const urlCouplingIssues = validateUrlRunCoupling(
    ownUrl,
    ownMode,
    ownNoHitstop,
    ownRequestedSeed,
    ownSeed,
    ownStressTargetCount,
    ownEnvStartTide,
    ownRequestedStartTide,
    ownStartTide,
  );
  for (let ui = 0; ui < urlCouplingIssues.length; ui += 1) {
    addIssue(`${label}: ${urlCouplingIssues[ui]!}`);
  }
  const ownMetaLoadStatus = readOwnField(g, 'metaLoadStatus');
  if (ownMetaLoadStatus !== 'ok') {
    addIssue(`${label}: gameplay.metaLoadStatus=${formatSafeValue(ownMetaLoadStatus)} (must be ok)`);
  }
  const hasOwnUnlockedCount = hasOwnField(g, 'unlockedCardCount');
  const ownUnlockedCount = readOwnField(g, 'unlockedCardCount');
  if (
    !hasOwnUnlockedCount ||
    (ownUnlockedCount !== null && !isValidSafeNonNegativeInt(ownUnlockedCount))
  ) {
    addIssue(`${label}: gameplay.unlockedCardCount=${hasOwnUnlockedCount ? formatSafeValue(ownUnlockedCount) : '<missing>'} (must be null or finite non-negative integer)`);
  }
  const ownDamageOverlapsPeak = readOwnField(g, 'damageOverlapsPeak');
  if (!isValidSafeNonNegativeInt(ownDamageOverlapsPeak)) {
    addIssue(`${label}: gameplay.damageOverlapsPeak=${formatSafeValue(ownDamageOverlapsPeak)} (must be finite non-negative integer)`);
  }
  const hasOwnLastRunAsh = hasOwnField(g, 'lastRunAshEarned');
  const ownLastRunAsh = readOwnField(g, 'lastRunAshEarned');
  if (
    !hasOwnLastRunAsh ||
    (ownLastRunAsh !== null &&
      (typeof ownLastRunAsh !== 'number' || !Number.isFinite(ownLastRunAsh) || ownLastRunAsh < 0))
  ) {
    addIssue(`${label}: gameplay.lastRunAshEarned=${hasOwnLastRunAsh ? formatSafeValue(ownLastRunAsh) : '<missing>'} (must be null or finite non-negative number)`);
  }
  const ownThrottleDown = readOwnField(g, 'throttleDownCount');
  if (!isValidSafeNonNegativeInt(ownThrottleDown)) {
    addIssue(`${label}: gameplay.throttleDownCount=${formatSafeValue(ownThrottleDown)} (must be finite non-negative integer)`);
  }
  const ownThrottleUp = readOwnField(g, 'throttleUpCount');
  if (!isValidSafeNonNegativeInt(ownThrottleUp)) {
    addIssue(`${label}: gameplay.throttleUpCount=${formatSafeValue(ownThrottleUp)} (must be finite non-negative integer)`);
  }
  const ownObservedThrottleChanges = readOwnField(g, 'observedThrottleChanges');
  if (!isValidSafeNonNegativeInt(ownObservedThrottleChanges)) {
    addIssue(`${label}: gameplay.observedThrottleChanges=${formatSafeValue(ownObservedThrottleChanges)} (must be finite non-negative integer)`);
  }
  validateStrictCountMap(readOwnField(g, 'seenAshlingKinds'), 'gameplay.seenAshlingKinds', label, issues);
  validateStrictCountMap(readOwnField(g, 'offeredCardIds'), 'gameplay.offeredCardIds', label, issues);

  const ownUnrecognizedAshlings = readOwnField(g, 'unrecognizedAshlingKinds');
  const badAshlingReason = formatInvalidEntityIdListReason(ownUnrecognizedAshlings);
  if (badAshlingReason !== null) {
    addIssue(`${label}: gameplay.unrecognizedAshlingKinds ${badAshlingReason}`);
  }
  const ownUnrecognizedCards = readOwnField(g, 'unrecognizedOfferedCardIds');
  const badCardReason = formatInvalidEntityIdListReason(ownUnrecognizedCards);
  if (badCardReason !== null) {
    addIssue(`${label}: gameplay.unrecognizedOfferedCardIds ${badCardReason}`);
  }

  const ownConsoleErrors = readOwnField(r, 'consoleErrors');
  if (!isSafePlainArray(ownConsoleErrors) || ownConsoleErrors.length > 0) {
    addIssue(`${label}: consoleErrors.length=${isSafePlainArray(ownConsoleErrors) ? ownConsoleErrors.length : formatSafeValue(ownConsoleErrors)} (must be 0)`);
  }
  const ownConsoleErrorCount = readOwnField(g, 'consoleErrorCount');
  if (
    typeof ownConsoleErrorCount !== 'number' ||
    !Number.isFinite(ownConsoleErrorCount) ||
    ownConsoleErrorCount !== 0
  ) {
    addIssue(`${label}: gameplay.consoleErrorCount=${formatSafeValue(ownConsoleErrorCount)} (must be 0)`);
  }

  const hasIssue = (msg: string): boolean => {
    for (let i = 0; i < issues.length; i += 1) {
      if (Object.prototype.hasOwnProperty.call(issues, i) && issues[i] === msg) {
        return true;
      }
    }
    return false;
  };
  const pushUniqueCoreIssues = (extra: readonly string[]): void => {
    const extraLen = safeArrayLength(extra);
    if (extraLen === null) {
      if (!hasIssue(CORRUPTED_SPARSE_ISSUE_SENTINEL)) {
        addIssue(CORRUPTED_SPARSE_ISSUE_SENTINEL);
      }
      return;
    }
    for (let i = 0; i < extraLen; i += 1) {
      const msg = Object.prototype.hasOwnProperty.call(extra, i)
        ? extra[i]!
        : CORRUPTED_SPARSE_ISSUE_SENTINEL;
      if (!hasIssue(msg)) {
        addIssue(msg);
      }
    }
  };
  pushUniqueCoreIssues(validateOutcomeHpBounds(r, label, { enforceDefeatZeroHp: true }));
  pushUniqueCoreIssues(validateSimActiveCombatFrameWorkMs(r, label));
  pushUniqueCoreIssues(validateThrottleAndRedlineConsistency(r, label));
  pushUniqueCoreIssues(
    validateBossAndDeathContextIntegrity(r, label, {
      requireDeathContextOnDefeat: true,
      requireSeenAshlingKinds: true,
    }),
  );
  pushUniqueCoreIssues(validateDifficultyGateIntegrity(r, label));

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
  const invalidReportMsg = describeInvalidReportSections(r, label, ['gameplay']);
  if (invalidReportMsg !== null) {
    return [invalidReportMsg];
  }
  const issues: string[] = [];
  const g = readOwnField(r, 'gameplay');
  const rawMaxHp = readOwnField(g, 'maxHp');
  const rawFinalHp = readOwnField(g, 'finalHp');
  const rawOutcome = readOwnField(g, 'outcome');
  const maxHpNum =
    typeof rawMaxHp === 'number' && Number.isFinite(rawMaxHp) && rawMaxHp > 0 ? rawMaxHp : null;
  const finalHpNum =
    typeof rawFinalHp === 'number' && Number.isFinite(rawFinalHp) && rawFinalHp >= 0
      ? rawFinalHp
      : null;

  if (maxHpNum === null) {
    safeAppendArray(issues, `${label}: gameplay.maxHp=${formatSafeValue(rawMaxHp)} (must be finite number > 0)`);
  }
  if (finalHpNum === null) {
    safeAppendArray(issues, `${label}: gameplay.finalHp=${formatSafeValue(rawFinalHp)} (must be finite number >= 0)`);
  } else if (maxHpNum !== null && finalHpNum > maxHpNum + 1e-6) {
    safeAppendArray(issues, `${label}: gameplay.finalHp=${finalHpNum} exceeds gameplay.maxHp=${maxHpNum}`);
  }

  if (rawOutcome === 'victory' && finalHpNum !== null && finalHpNum <= 0) {
    safeAppendArray(issues, `${label}: gameplay.finalHp=${finalHpNum} (must be > 0 for outcome=victory)`);
  }
  if (
    readOwnField(options, 'enforceDefeatZeroHp') === true &&
    rawOutcome === 'defeat' &&
    finalHpNum !== null &&
    finalHpNum > 0
  ) {
    safeAppendArray(issues, `${label}: gameplay.finalHp=${finalHpNum} (must be 0 for outcome=defeat)`);
  }

  return issues;
}

/**
 * [R46-A / P2 / P3 / R50-B / R52-B / R61-6 / R63-7] Shared per-run provenance validator enforced by
 * `evaluateComparableMultiRunSpread`, direct callers, and `evaluatePolicyPairGate`.
 */
export function validateRunProvenance(
  r: PlaytestRunReport,
  label: string,
): string[] {
  const invalidReportMsg = describeInvalidReportSections(r, label);
  if (invalidReportMsg !== null) {
    return [invalidReportMsg];
  }
  const issues: string[] = [];
  safeAppendAll(
    issues,
    validateCoreSingleRunProvenance(r, label, {
      allowDirty: false,
      enforcePerfByTideSum: true,
    }),
  );

  const g = readOwnField(r, 'gameplay');
  const ownUnrecognizedAshlings = readOwnField(g, 'unrecognizedAshlingKinds');
  if (
    formatInvalidEntityIdListReason(ownUnrecognizedAshlings) === null &&
    isSafePlainArray(ownUnrecognizedAshlings) &&
    ownUnrecognizedAshlings.length > 0
  ) {
    safeAppendArray(
      issues,
      `${label}: gameplay.unrecognizedAshlingKinds=[${Array.prototype.join.call(ownUnrecognizedAshlings, ', ')}] (bot harness does not recognize all live ashling kinds)`,
    );
  }
  const ownUnrecognizedCards = readOwnField(g, 'unrecognizedOfferedCardIds');
  if (
    formatInvalidEntityIdListReason(ownUnrecognizedCards) === null &&
    isSafePlainArray(ownUnrecognizedCards) &&
    ownUnrecognizedCards.length > 0
  ) {
    safeAppendArray(
      issues,
      `${label}: gameplay.unrecognizedOfferedCardIds=[${Array.prototype.join.call(ownUnrecognizedCards, ', ')}] (bot harness does not recognize all live upgrade/tuning cards)`,
    );
  }

  return issues;
}

/**
 * [R42-4 / R43-4 / R46-A] Enforces strict cross-run comparability before summarizing multi-run benchmark spread.
 * Rejects mixed screenshotsEnabled/mode/noHitstop/seed/outcome/turret/tree-hash/viewport/chrome/platform/flags/warmup/measured
 * settings, timeout/non-ok meta loads, seed drift, dirty working trees, console errors, or corrupted zero-frame / non-positive timings.
 */
export function evaluateComparableMultiRunSpread(
  reports: readonly PlaytestRunReport[],
  warnThresholdRatio = DEFAULT_P50_WARN_THRESHOLD_RATIO,
  options?: ComparableMultiRunSpreadOptions,
): ComparableMultiRunSpreadResult & { readonly thresholds: ComparableSpreadThresholds } {
  const optSnap = snapshotComparableSpreadOptions(options, true);
  const thresholds = resolveComparableSpreadThresholdsFromSnapshot(warnThresholdRatio, optSnap);
  const thresholdIssues = validateComparableSpreadThresholdOverridesFromSnapshot(
    warnThresholdRatio,
    optSnap,
    thresholds,
  );
  const allowReducedMotion =
    optSnap.validPlainRecord &&
    optSnap.allowReducedMotion.present &&
    !optSnap.allowReducedMotion.threw &&
    optSnap.allowReducedMotion.value === true;

  if (!safeIsArray(reports) || isNodeUtilExoticObjectSafe(reports) || !isPlainArraySafe(reports)) {
    return {
      comparable: false,
      issues: ['reports must be an array', ...thresholdIssues],
      spread: evaluateMultiRunSpread([], thresholds.p50),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      thresholds,
    };
  }
  const reportsLen = safeArrayLength(reports);
  if (reportsLen === null) {
    return {
      comparable: false,
      issues: ['reports must be an array', ...thresholdIssues],
      spread: evaluateMultiRunSpread([], thresholds.p50),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      thresholds,
    };
  }

  let ownKeys: string[];
  try {
    ownKeys = Object.getOwnPropertyNames(reports);
  } catch {
    return {
      comparable: false,
      issues: ['reports must be an array', ...thresholdIssues],
      spread: evaluateMultiRunSpread([], thresholds.p50),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      thresholds,
    };
  }

  const issues: string[] = [...thresholdIssues];
  const addIssue = (msg: string): void => {
    safeAppendArray(issues, msg);
  };
  if (reportsLen < 2) {
    addIssue(`at least 2 reports are required to evaluate multi-run spread (got ${reportsLen})`);
  }

  let presentIdxBuf = new Float64Array(8);
  let presentIdxCount = 0;
  for (let k = 0; k < ownKeys.length; k += 1) {
    if (!Object.prototype.hasOwnProperty.call(ownKeys, k)) {
      continue;
    }
    const key = ownKeys[k];
    if (typeof key !== 'string' || !isCanonicalArrayIndexKey(key, reportsLen)) {
      continue;
    }
    if (presentIdxCount === presentIdxBuf.length) {
      const nextBuf = new Float64Array(presentIdxBuf.length * 2);
      nextBuf.set(presentIdxBuf);
      presentIdxBuf = nextBuf;
    }
    presentIdxBuf[presentIdxCount] = Number(key);
    presentIdxCount += 1;
  }
  const sortedPresentIndices = presentIdxBuf.subarray(0, presentIdxCount).sort();

  const holeCount = reportsLen - presentIdxCount;
  if (holeCount > 0) {
    const maxDetailedHoles = 8;
    let emittedHoles = 0;
    let cursor = 0;
    for (let pi = 0; pi < presentIdxCount && emittedHoles < maxDetailedHoles; pi += 1) {
      const presentIdx = sortedPresentIndices[pi]!;
      while (cursor < presentIdx && emittedHoles < maxDetailedHoles) {
        addIssue(`run[${cursor}]: sparse hole`);
        cursor += 1;
        emittedHoles += 1;
      }
      cursor = presentIdx + 1;
    }
    while (cursor < reportsLen && emittedHoles < maxDetailedHoles) {
      addIssue(`run[${cursor}]: sparse hole`);
      cursor += 1;
      emittedHoles += 1;
    }
    if (holeCount > maxDetailedHoles) {
      addIssue(
        `reports contains ${holeCount} sparse hole(s) (length=${reportsLen}, ownIndices=${presentIdxCount})`,
      );
    }
  }

  const validEntries: Array<{ readonly index: number; readonly report: PlaytestRunReport }> = [];
  const reportsRecord = reports as unknown as Record<string, unknown>;
  for (let pi = 0; pi < presentIdxCount; pi += 1) {
    const i = sortedPresentIndices[pi]!;
    const rawProp = readOwnPropSafe(reportsRecord, String(i));
    if (rawProp.threw) {
      addIssue(`run[${i}]: invalid report object (property getter threw)`);
      continue;
    }
    const rawReport: unknown = rawProp.value;
    if (!isPlainSubRecord(rawReport)) {
      const kind =
        rawReport === null ? 'null' : safeIsArray(rawReport) ? 'array' : typeof rawReport;
      addIssue(`run[${i}]: invalid report object (got ${kind})`);
      continue;
    }
    const malformedSections: string[] = [];
    if (!isPlainSubRecord(readOwnField(rawReport, 'gameplay'))) {
      safeAppendArray(malformedSections, 'gameplay');
    }
    if (!isPlainSubRecord(readOwnField(rawReport, 'performance'))) {
      safeAppendArray(malformedSections, 'performance');
    }
    if (!isPlainSubRecord(readOwnField(rawReport, 'environment'))) {
      safeAppendArray(malformedSections, 'environment');
    }
    if (malformedSections.length > 0) {
      addIssue(
        `run[${i}]: invalid report object (missing/malformed ${malformedSections.join(', ')})`,
      );
      continue;
    }

    const r = rawReport as unknown as PlaytestRunReport;
    safeAppendArray(validEntries, { index: i, report: r });
    const rGameplay = readOwnField(r, 'gameplay');
    const rPerf = readOwnField(r, 'performance');
    const rEnv = readOwnField(r, 'environment');
    let provIssues: string[];
    try {
      provIssues = validateRunProvenance(r, `run[${i}]`);
    } catch {
      provIssues = [`run[${i}]: provenance validation failed`];
    }
    for (let pvi = 0; pvi < provIssues.length; pvi += 1) {
      if (Object.prototype.hasOwnProperty.call(provIssues, pvi)) {
        addIssue(provIssues[pvi]!);
      } else {
        addIssue(`run[${i}]: provenance validation issue #${pvi}`);
      }
    }

    const rmMeta = readOwnReducedMotion(rEnv);
    if (rmMeta.valid && rmMeta.present && rmMeta.value === true && !allowReducedMotion) {
      addIssue(
        `run[${i}]: environment.reducedMotion=true reduces particles/VFX and is excluded from baseline comparability by default (pass { allowReducedMotion: true } to compare reduced-motion runs explicitly)`,
      );
    }

    const cfw = readOwnField(rPerf, 'combatFrameWorkMs');
    const cfwOwnCount = readOwnField(cfw, 'count');
    const ownCombatFrames = readOwnField(rGameplay, 'combatFrames');
    if (isValidNonNegativeInt(ownCombatFrames) && ownCombatFrames === 0) {
      addIssue(
        `run[${i}]: performance.combatFrameWorkMs.count=0 (must be finite integer > 0)`,
      );
    }

    const ownGameplayMeasuredFrames = readOwnField(rGameplay, 'measuredFrames');
    const ownPerfMeasuredFrames = readOwnField(rPerf, 'measuredFrames');
    if (
      typeof ownGameplayMeasuredFrames !== 'number' ||
      !Number.isInteger(ownGameplayMeasuredFrames) ||
      ownGameplayMeasuredFrames <= 0 ||
      typeof ownPerfMeasuredFrames !== 'number' ||
      !Number.isInteger(ownPerfMeasuredFrames) ||
      ownPerfMeasuredFrames <= 0 ||
      ownPerfMeasuredFrames !== ownGameplayMeasuredFrames
    ) {
      addIssue(
        `run[${i}]: measuredFrames invalid or desynced gameplay=${formatSafeValue(ownGameplayMeasuredFrames)} performance=${formatSafeValue(ownPerfMeasuredFrames)} (must be positive equal integers)`,
      );
    }

    const ownMode = readOwnField(r, 'mode');
    if (
      ownMode === 'stress' &&
      typeof cfwOwnCount === 'number' &&
      Number.isInteger(cfwOwnCount) &&
      typeof ownPerfMeasuredFrames === 'number' &&
      Number.isInteger(ownPerfMeasuredFrames) &&
      cfwOwnCount !== ownPerfMeasuredFrames
    ) {
      addIssue(
        `run[${i}]: performance.combatFrameWorkMs.count=${formatSafeValue(cfwOwnCount)} (must equal measuredFrames=${formatSafeValue(ownPerfMeasuredFrames)} in stress mode)`,
      );
    }

    const ownPerfWarmupFrames = readOwnField(rPerf, 'warmupFrames');
    const ownHitstopFrozenFrames = readOwnField(rPerf, 'hitstopFrozenFrames');
    if (ownMode === 'stress') {
      const ownFinalTick = readOwnField(rGameplay, 'finalTick');
      const ownNoHitstop = readOwnField(r, 'noHitstop');
      const ownTicksPerFrame = readOwnField(r, 'ticksPerFrame');
      if (!isValidNonNegativeInt(ownFinalTick) || ownFinalTick <= 0) {
        addIssue(
          `run[${i}]: gameplay.finalTick=${formatSafeValue(ownFinalTick)} (must be finite positive integer in stress mode)`,
        );
      } else if (
        ownNoHitstop === true &&
        isValidNonNegativeInt(ownPerfWarmupFrames) &&
        isValidNonNegativeInt(ownPerfMeasuredFrames) &&
        typeof ownTicksPerFrame === 'number' &&
        Number.isInteger(ownTicksPerFrame) &&
        ownTicksPerFrame >= 1
      ) {
        const minExpectedTick = (ownPerfWarmupFrames + ownPerfMeasuredFrames) * ownTicksPerFrame;
        if (ownFinalTick < minExpectedTick) {
          addIssue(
            `run[${i}]: gameplay.finalTick=${ownFinalTick} (< ${minExpectedTick} = (warmupFrames=${ownPerfWarmupFrames} + measuredFrames=${ownPerfMeasuredFrames}) * ticksPerFrame=${ownTicksPerFrame} in stress noHitstop mode)`,
          );
        }
      } else if (
        ownNoHitstop === false &&
        isValidNonNegativeInt(ownPerfWarmupFrames) &&
        isValidNonNegativeInt(ownPerfMeasuredFrames) &&
        isValidNonNegativeInt(ownHitstopFrozenFrames) &&
        typeof ownTicksPerFrame === 'number' &&
        Number.isInteger(ownTicksPerFrame) &&
        ownTicksPerFrame >= 1
      ) {
        const minExpectedTick = Math.max(0, ownPerfMeasuredFrames - ownHitstopFrozenFrames);
        const maxExpectedTick =
          Math.max(0, ownPerfWarmupFrames + ownPerfMeasuredFrames - ownHitstopFrozenFrames) *
          ownTicksPerFrame;
        if (ownFinalTick < minExpectedTick) {
          addIssue(
            `run[${i}]: gameplay.finalTick=${ownFinalTick} (< ${minExpectedTick} = max(0, measuredFrames=${ownPerfMeasuredFrames} - hitstopFrozenFrames=${ownHitstopFrozenFrames}) in stress hitstop mode; each non-frozen combat frame advances >= 1 tick)`,
          );
        } else if (ownFinalTick > maxExpectedTick) {
          addIssue(
            `run[${i}]: gameplay.finalTick=${ownFinalTick} (> ${maxExpectedTick} = max(0, warmupFrames=${ownPerfWarmupFrames} + measuredFrames=${ownPerfMeasuredFrames} - hitstopFrozenFrames=${ownHitstopFrozenFrames}) * ticksPerFrame=${ownTicksPerFrame} in stress hitstop mode)`,
          );
        }
      }
      const ownKills = readOwnField(rGameplay, 'kills');
      if (!isValidNonNegativeInt(ownKills) || ownKills <= 0) {
        addIssue(
          `run[${i}]: gameplay.kills=${formatSafeValue(ownKills)} (must be finite positive integer in stress mode)`,
        );
      }
      const targetCount = readOwnField(rGameplay, 'stressTargetCount');
      if (typeof targetCount === 'number' && Number.isFinite(targetCount) && targetCount > 0) {
        const peaksObj = readOwnField(rGameplay, 'peakConcurrentByTide');
        if (isPlainObject(peaksObj)) {
          let maxPeak = 0;
          let badPeakEntry: string | null = null;
          for (const [tideKey, val] of Object.entries(peaksObj)) {
            if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
              badPeakEntry = `${tideKey}=${formatSafeValue(val)}`;
              break;
            }
            if (val > maxPeak) {
              maxPeak = val;
            }
          }
          if (badPeakEntry !== null) {
            addIssue(
              `run[${i}]: gameplay.peakConcurrentByTide contains invalid entry ${badPeakEntry} (must be finite non-negative number)`,
            );
          } else {
            const minRequiredPeak = targetCount * 0.9;
            if (maxPeak < minRequiredPeak) {
              addIssue(
                `run[${i}]: gameplay.peakConcurrent=${maxPeak} (< ${minRequiredPeak} = 90% of stressTargetCount=${targetCount})`,
              );
            }
          }
        } else {
          addIssue(
            `run[${i}]: gameplay.peakConcurrentByTide is missing or malformed in stress mode (expected peak >= ${targetCount * 0.9})`,
          );
        }
      }
    }
  }

  let validTimerCount = 0;
  let allValidTimers = reportsLen >= 2 && validEntries.length === reportsLen;
  for (let vi = 0; vi < validEntries.length; vi += 1) {
    const r = validEntries[vi]!.report;
    if (
      !isPlainObject(r.environment) ||
      !isValidTimerResolutionMs(
        readOwnField(r.environment, 'crossOriginIsolated'),
        readOwnField(r.environment, 'timerResolutionMs'),
      )
    ) {
      allValidTimers = false;
    } else {
      validTimerCount += 1;
    }
  }
  if (allValidTimers && validTimerCount >= 2) {
    let minTimer = Infinity;
    let maxTimer = -Infinity;
    for (let vi = 0; vi < validEntries.length; vi += 1) {
      const t = readOwnField(validEntries[vi]!.report.environment, 'timerResolutionMs') as number;
      if (t < minTimer) minTimer = t;
      if (t > maxTimer) maxTimer = t;
    }
    if (minTimer > 0 && maxTimer / minTimer > 2.0 + 1e-9) {
      addIssue(
        `environment.timerResolutionMs ratio mismatch: max=${maxTimer}ms / min=${minTimer}ms (${roundMetric(maxTimer / minTimer, 2)}x > 2.0x)`,
      );
    }
  }

  const formatComparableViewport = (vp: unknown): string => {
    if (!isPlainObject(vp)) {
      return '<invalid>';
    }
    const mobileMeta = readOwnViewportMobile(vp);
    const mobileLabel = mobileMeta.valid
      ? String(mobileMeta.value)
      : formatSafeValue(mobileMeta.raw);
    return `${formatSafeValue(readOwnField(vp, 'width'))}x${formatSafeValue(readOwnField(vp, 'height'))}@${formatSafeValue(readOwnField(vp, 'dpr'))}x[mobile=${mobileLabel}](${formatSafeValue(readOwnField(vp, 'backingWidth'))}x${formatSafeValue(readOwnField(vp, 'backingHeight'))}@t${formatSafeValue(readOwnField(vp, 'textResolution'))})`;
  };

  if (validEntries.length >= 1) {
    const base = validEntries[0]!.report;
    for (let vi = 1; vi < validEntries.length; vi += 1) {
      const i = validEntries[vi]!.index;
      const cur = validEntries[vi]!.report;
      const checkField = (label: string, a: unknown, b: unknown): void => {
        if (a !== b) {
          addIssue(`run[${i}] ${label} mismatch: ${formatSafeValue(a)} vs ${formatSafeValue(b)}`);
        }
      };
      checkField('mode', readOwnField(base, 'mode'), readOwnField(cur, 'mode'));
      checkField('policy', readOwnField(base, 'policy'), readOwnField(cur, 'policy'));
      checkField('noHitstop', readOwnField(base, 'noHitstop'), readOwnField(cur, 'noHitstop'));
      checkField(
        'ticksPerFrame',
        readOwnField(base, 'ticksPerFrame'),
        readOwnField(cur, 'ticksPerFrame'),
      );
      checkField(
        'gameplay.outcome',
        readOwnField(base.gameplay, 'outcome'),
        readOwnField(cur.gameplay, 'outcome'),
      );
      checkField(
        'gameplay.turretId',
        readOwnExactNonBlankString(base.gameplay, 'turretId'),
        readOwnExactNonBlankString(cur.gameplay, 'turretId'),
      );
      checkField(
        'gameplay.simTurretId',
        readOwnExactNonBlankString(base.gameplay, 'simTurretId'),
        readOwnExactNonBlankString(cur.gameplay, 'simTurretId'),
      );
      checkField(
        'gameplay.stressTargetCount',
        readOwnField(base.gameplay, 'stressTargetCount') ?? null,
        readOwnField(cur.gameplay, 'stressTargetCount') ?? null,
      );
      checkField(
        'gameplay.seed',
        readOwnField(base.gameplay, 'seed'),
        readOwnField(cur.gameplay, 'seed'),
      );
      checkField(
        'gameplay.startTide',
        readOwnField(base.gameplay, 'startTide') ?? null,
        readOwnField(cur.gameplay, 'startTide') ?? null,
      );
      const baseHasUnlockedCount = hasOwnField(base.gameplay, 'unlockedCardCount');
      const curHasUnlockedCount = hasOwnField(cur.gameplay, 'unlockedCardCount');
      const baseUnlockedCount = readOwnField(base.gameplay, 'unlockedCardCount');
      const curUnlockedCount = readOwnField(cur.gameplay, 'unlockedCardCount');
      if (
        baseHasUnlockedCount &&
        curHasUnlockedCount &&
        isValidUnlockedCount(baseUnlockedCount) &&
        isValidUnlockedCount(curUnlockedCount)
      ) {
        checkField('gameplay.unlockedCardCount', baseUnlockedCount, curUnlockedCount);
      }
      // [R79-8] Enforce appliedUpgrades and preAppliedUpgrades parity in BOTH normal and stress modes
      checkField(
        'gameplay.appliedUpgrades',
        normalizeComparableStringList(
          readOwnField(base.gameplay, 'appliedUpgrades') as readonly string[] | null | undefined,
        ),
        normalizeComparableStringList(
          readOwnField(cur.gameplay, 'appliedUpgrades') as readonly string[] | null | undefined,
        ),
      );
      checkField(
        'gameplay.preAppliedUpgrades',
        normalizeComparableStringList(
          readOwnField(base.gameplay, 'preAppliedUpgrades') as readonly string[] | null | undefined,
        ),
        normalizeComparableStringList(
          readOwnField(cur.gameplay, 'preAppliedUpgrades') as readonly string[] | null | undefined,
        ),
      );
      checkField(
        'gameplay.upgradesPickedCount',
        readOwnField(base.gameplay, 'upgradesPickedCount'),
        readOwnField(cur.gameplay, 'upgradesPickedCount'),
      );
      const upgradePickDiffs = compareUpgradePicks(
        readOwnField(base.gameplay, 'upgradesPicked') as
          | readonly UpgradePickRecord[]
          | null
          | undefined,
        readOwnField(cur.gameplay, 'upgradesPicked') as
          | readonly UpgradePickRecord[]
          | null
          | undefined,
      );
      if (upgradePickDiffs.length > 0) {
        const firstPickDiff = upgradePickDiffs[0]!;
        addIssue(
          `run[${i}] gameplay.${firstPickDiff.field} mismatch: ${formatSafeValue(firstPickDiff.run1)} vs ${formatSafeValue(firstPickDiff.run2)}`,
        );
      }
      checkField(
        'environment.gameTreeHash',
        readOwnField(base.environment, 'gameTreeHash'),
        readOwnField(cur.environment, 'gameTreeHash'),
      );
      checkField(
        'environment.qaHarnessTreeHash',
        readOwnField(base.environment, 'qaHarnessTreeHash'),
        readOwnField(cur.environment, 'qaHarnessTreeHash'),
      );
      if (
        readOwnField(base.environment, 'gameDirty') === false &&
        readOwnField(base.environment, 'qaHarnessDirty') === false &&
        readOwnField(cur.environment, 'gameDirty') === false &&
        readOwnField(cur.environment, 'qaHarnessDirty') === false
      ) {
        checkField(
          'environment.gitDirty',
          readOwnField(base.environment, 'gitDirty'),
          readOwnField(cur.environment, 'gitDirty'),
        );
      }
      checkField(
        'environment.phaserMode',
        readOwnField(base.environment, 'phaserMode'),
        readOwnField(cur.environment, 'phaserMode'),
      );
      // [R92-4 Part 2] Require exact cross-run parity on environment.phaserSlimHash when present on any compared run
      const baseSlimHash = readOwnPhaserSlimHash(base.environment);
      const curSlimHash = readOwnPhaserSlimHash(cur.environment);
      if (
        baseSlimHash.valid &&
        curSlimHash.valid &&
        (baseSlimHash.present !== curSlimHash.present || baseSlimHash.value !== curSlimHash.value)
      ) {
        addIssue(
          `run[${i}] environment.phaserSlimHash mismatch: ${baseSlimHash.present ? formatSafeValue(baseSlimHash.value) : '<missing>'} vs ${curSlimHash.present ? formatSafeValue(curSlimHash.value) : '<missing>'}`,
        );
      }
      checkField(
        'environment.screenshotsEnabled',
        readOwnField(base.environment, 'screenshotsEnabled'),
        readOwnField(cur.environment, 'screenshotsEnabled'),
      );
      checkField(
        'environment.pace',
        readOwnField(base.environment, 'pace'),
        readOwnField(cur.environment, 'pace'),
      );
      checkField(
        'environment.policyVersion',
        readOwnField(base.environment, 'policyVersion'),
        readOwnField(cur.environment, 'policyVersion'),
      );
      checkField(
        'environment.unlockAllCards',
        readOwnField(base.environment, 'unlockAllCards'),
        readOwnField(cur.environment, 'unlockAllCards'),
      );
      checkField(
        'environment.startTide',
        readOwnField(base.environment, 'startTide'),
        readOwnField(cur.environment, 'startTide'),
      );
      checkField(
        'environment.crossOriginIsolated',
        readOwnField(base.environment, 'crossOriginIsolated'),
        readOwnField(cur.environment, 'crossOriginIsolated'),
      );
      checkField(
        'environment.chromeVersion',
        readOwnField(base.environment, 'chromeVersion'),
        readOwnField(cur.environment, 'chromeVersion'),
      );
      checkField(
        'environment.nodeVersion',
        readOwnField(base.environment, 'nodeVersion'),
        readOwnField(cur.environment, 'nodeVersion'),
      );
      checkField(
        'environment.platform',
        readOwnField(base.environment, 'platform'),
        readOwnField(cur.environment, 'platform'),
      );
      checkField(
        'environment.chromeFlags',
        normalizeComparableChromeFlags(
          readOwnField(base.environment, 'chromeFlags') as readonly string[] | null | undefined,
        ),
        normalizeComparableChromeFlags(
          readOwnField(cur.environment, 'chromeFlags') as readonly string[] | null | undefined,
        ),
      );
      checkField(
        'environment.rendererType',
        readOwnField(base.environment, 'rendererType'),
        readOwnField(cur.environment, 'rendererType'),
      );
      checkField(
        'environment.webglVendor',
        readOwnField(base.environment, 'webglVendor'),
        readOwnField(cur.environment, 'webglVendor'),
      );
      checkField(
        'environment.webglRenderer',
        readOwnField(base.environment, 'webglRenderer'),
        readOwnField(cur.environment, 'webglRenderer'),
      );
      checkField(
        'environment.viewport',
        formatComparableViewport(readOwnField(base.environment, 'viewport')),
        formatComparableViewport(readOwnField(cur.environment, 'viewport')),
      );
      // [R87-4] Reject cross-run environment.reducedMotion drift (true vs false OR present vs omitted)
      const baseReducedMotion = readOwnReducedMotion(base.environment);
      const curReducedMotion = readOwnReducedMotion(cur.environment);
      if (
        baseReducedMotion.valid &&
        curReducedMotion.valid &&
        (baseReducedMotion.present !== curReducedMotion.present ||
          baseReducedMotion.value !== curReducedMotion.value)
      ) {
        addIssue(
          `run[${i}] environment.reducedMotion mismatch: ${baseReducedMotion.present ? String(baseReducedMotion.value) : '<missing>'} vs ${curReducedMotion.present ? String(curReducedMotion.value) : '<missing>'}`,
        );
      }
      // [R88-1] Reject cross-run environment.mobileUserAgent drift (differing UA OR present vs omitted)
      const baseVpMobileForUa = readOwnViewportMobile(readOwnField(base.environment, 'viewport'));
      const curVpMobileForUa = readOwnViewportMobile(readOwnField(cur.environment, 'viewport'));
      if (baseVpMobileForUa.valid && curVpMobileForUa.valid) {
        const baseMobileUa = readOwnMobileUserAgent(base.environment, baseVpMobileForUa.value);
        const curMobileUa = readOwnMobileUserAgent(cur.environment, curVpMobileForUa.value);
        if (
          baseMobileUa.valid &&
          curMobileUa.valid &&
          (baseMobileUa.present !== curMobileUa.present ||
            baseMobileUa.value !== curMobileUa.value)
        ) {
          addIssue(
            `run[${i}] environment.mobileUserAgent mismatch: ${baseMobileUa.present ? formatSafeValue(baseMobileUa.value) : '<missing>'} vs ${curMobileUa.present ? formatSafeValue(curMobileUa.value) : '<missing>'}`,
          );
        }
      }
      checkField(
        'performance.warmupFrames',
        readOwnField(base.performance, 'warmupFrames'),
        readOwnField(cur.performance, 'warmupFrames'),
      );
      checkField(
        'performance.measuredFrames',
        readOwnField(base.performance, 'measuredFrames'),
        readOwnField(cur.performance, 'measuredFrames'),
      );
      checkField(
        'performance.combatFrameWorkMs.count',
        readOwnField(readOwnField(base.performance, 'combatFrameWorkMs'), 'count'),
        readOwnField(readOwnField(cur.performance, 'combatFrameWorkMs'), 'count'),
      );
      checkField(
        'performance.heapSummarySource',
        readOwnField(base.performance, 'heapSummarySource'),
        readOwnField(cur.performance, 'heapSummarySource'),
      );
      const baseNoHitstop = readOwnField(base, 'noHitstop');
      const curNoHitstop = readOwnField(cur, 'noHitstop');
      const baseMode = readOwnField(base, 'mode');
      const curMode = readOwnField(cur, 'mode');
      const baseGameplay = readOwnField(base, 'gameplay');
      const curGameplay = readOwnField(cur, 'gameplay');
      if (baseNoHitstop === false && curNoHitstop === false) {
        checkField(
          'performance.hitstopFrozenFrames',
          readOwnField(base.performance, 'hitstopFrozenFrames'),
          readOwnField(cur.performance, 'hitstopFrozenFrames'),
        );
      }
      if (baseMode === 'stress' && curMode === 'stress') {
        checkField(
          'gameplay.finalTide',
          readOwnField(baseGameplay, 'finalTide'),
          readOwnField(curGameplay, 'finalTide'),
        );
        checkField(
          'gameplay.finalTick',
          readOwnField(baseGameplay, 'finalTick'),
          readOwnField(curGameplay, 'finalTick'),
        );
        checkField(
          'gameplay.kills',
          readOwnField(baseGameplay, 'kills'),
          readOwnField(curGameplay, 'kills'),
        );
      }
      if (baseMode === 'normal' && curMode === 'normal') {
        checkField(
          'gameplay.finalTide',
          readOwnField(baseGameplay, 'finalTide'),
          readOwnField(curGameplay, 'finalTide'),
        );
        checkField(
          'gameplay.finalTick',
          readOwnField(baseGameplay, 'finalTick'),
          readOwnField(curGameplay, 'finalTick'),
        );
        checkField(
          'gameplay.kills',
          readOwnField(baseGameplay, 'kills'),
          readOwnField(curGameplay, 'kills'),
        );
      }
      // [R86-3] Enforce cross-run workload parity: per-tide peaks, throttle tiers, thermal/overheat counts,
      // damage overlaps, and per-tide perfByTide combat/simActive/peak slices
      const peakDiffs = compareNumberMap(
        'peakConcurrentByTide',
        readOwnField(baseGameplay, 'peakConcurrentByTide') as
          | Readonly<Record<string, number>>
          | null
          | undefined,
        readOwnField(curGameplay, 'peakConcurrentByTide') as
          | Readonly<Record<string, number>>
          | null
          | undefined,
      );
      if (peakDiffs.length > 0) {
        const firstPeakDiff = peakDiffs[0]!;
        addIssue(
          `run[${i}] gameplay.${firstPeakDiff.field} mismatch: ${formatSafeValue(firstPeakDiff.run1)} vs ${formatSafeValue(firstPeakDiff.run2)}`,
        );
      }
      const throttleTierDiffs = compareThrottleTierFrames(
        'throttleTierFrames',
        readOwnField(baseGameplay, 'throttleTierFrames'),
        readOwnField(curGameplay, 'throttleTierFrames'),
      );
      if (throttleTierDiffs.length > 0) {
        const firstTierDiff = throttleTierDiffs[0]!;
        addIssue(
          `run[${i}] gameplay.${firstTierDiff.field} mismatch: ${formatSafeValue(firstTierDiff.run1)} vs ${formatSafeValue(firstTierDiff.run2)}`,
        );
      }
      checkField(
        'gameplay.redlineFrames',
        readOwnField(baseGameplay, 'redlineFrames'),
        readOwnField(curGameplay, 'redlineFrames'),
      );
      checkField(
        'gameplay.overheatCount',
        readOwnField(baseGameplay, 'overheatCount'),
        readOwnField(curGameplay, 'overheatCount'),
      );
      checkField(
        'gameplay.overheatedFrames',
        readOwnField(baseGameplay, 'overheatedFrames'),
        readOwnField(curGameplay, 'overheatedFrames'),
      );
      checkField(
        'gameplay.damageOverlapsPeak',
        readOwnField(baseGameplay, 'damageOverlapsPeak'),
        readOwnField(curGameplay, 'damageOverlapsPeak'),
      );
      const basePerfByTide = readOwnField(base.performance, 'perfByTide');
      const curPerfByTide = readOwnField(cur.performance, 'perfByTide');
      if (isPlainObject(basePerfByTide) && isPlainObject(curPerfByTide)) {
        const allPerfTideKeys = Array.from(
          new Set([...Object.keys(basePerfByTide), ...Object.keys(curPerfByTide)]),
        ).sort((x, y) => {
          const nx = Number(x);
          const ny = Number(y);
          if (Number.isFinite(nx) && Number.isFinite(ny) && nx !== ny) {
            return nx - ny;
          }
          return x.localeCompare(y);
        });
        for (let ti = 0; ti < allPerfTideKeys.length; ti += 1) {
          const tideKey = allPerfTideKeys[ti]!;
          const bHas = Object.prototype.hasOwnProperty.call(basePerfByTide, tideKey);
          const cHas = Object.prototype.hasOwnProperty.call(curPerfByTide, tideKey);
          if (!bHas || !cHas) {
            addIssue(
              `run[${i}] performance.perfByTide[${tideKey}] mismatch: ${bHas ? '<present>' : '<missing>'} vs ${cHas ? '<present>' : '<missing>'}`,
            );
            continue;
          }
          const bSlice: unknown = basePerfByTide[tideKey];
          const cSlice: unknown = curPerfByTide[tideKey];
          if (!isPlainObject(bSlice) || !isPlainObject(cSlice)) {
            continue;
          }
          checkField(
            `performance.perfByTide[${tideKey}].combatFrames`,
            readOwnField(bSlice, 'combatFrames'),
            readOwnField(cSlice, 'combatFrames'),
          );
          checkField(
            `performance.perfByTide[${tideKey}].simActiveCombatFrames`,
            readOwnField(bSlice, 'simActiveCombatFrames'),
            readOwnField(cSlice, 'simActiveCombatFrames'),
          );
          checkField(
            `performance.perfByTide[${tideKey}].peakConcurrent`,
            readOwnField(bSlice, 'peakConcurrent'),
            readOwnField(cSlice, 'peakConcurrent'),
          );
        }
      }
      // [R93-6] Enforce steady-state post-hydration & CDP post-GC baseline availability/frame symmetry
      const readGcPointState = (
        perf: unknown,
        mbKey: string,
        frameKey: string,
      ): {
        readonly present: boolean;
        readonly captured: boolean;
        readonly frame: unknown;
      } => {
        const rawMb = readOwnField(perf, mbKey);
        const rawFrame = readOwnField(perf, frameKey);
        const present =
          (hasOwnField(perf, mbKey) && rawMb !== undefined) ||
          (hasOwnField(perf, frameKey) && rawFrame !== undefined);
        const captured = typeof rawMb === 'number' && Number.isFinite(rawMb) && rawMb >= 0;
        return { present, captured, frame: rawFrame };
      };
      const checkGcPointParity = (
        labelPrefix: string,
        mbKey: string,
        frameKey: string,
      ): void => {
        const basePt = readGcPointState(base.performance, mbKey, frameKey);
        const curPt = readGcPointState(cur.performance, mbKey, frameKey);
        if (basePt.captured !== curPt.captured) {
          const baseDesc = basePt.captured
            ? `captured@frame=${formatSafeValue(basePt.frame)}`
            : basePt.present
              ? 'null'
              : '<missing>';
          const curDesc = curPt.captured
            ? `captured@frame=${formatSafeValue(curPt.frame)}`
            : curPt.present
              ? 'null'
              : '<missing>';
          addIssue(
            `run[${i}] performance.${labelPrefix} availability mismatch: ${baseDesc} vs ${curDesc}`,
          );
        } else if (basePt.captured && curPt.captured && basePt.frame !== curPt.frame) {
          addIssue(
            `run[${i}] performance.${frameKey} mismatch: ${formatSafeValue(basePt.frame)} vs ${formatSafeValue(curPt.frame)}`,
          );
        }
      };
      checkGcPointParity('cdpPostGcSteadyStart', 'cdpPostGcSteadyStartMb', 'cdpPostGcSteadyStartFrame');
      checkGcPointParity('cdpPostGcStart', 'cdpPostGcStartMb', 'cdpPostGcStartFrame');
      checkGcPointParity('cdpPostGcEnd', 'cdpPostGcEndMb', 'cdpPostGcEndFrame');
      if (
        readOwnField(base.environment, 'screenshotsEnabled') === true &&
        readOwnField(cur.environment, 'screenshotsEnabled') === true
      ) {
        const baseShots = readOwnField(base, 'screenshots');
        const curShots = readOwnField(cur, 'screenshots');
        const baseShotsValid = isSafePlainArray(baseShots) && isPlainArraySafe(baseShots);
        const curShotsValid = isSafePlainArray(curShots) && isPlainArraySafe(curShots);
        const baseLen = baseShotsValid ? (safeArrayLength(baseShots) ?? -1) : -1;
        const curLen = curShotsValid ? (safeArrayLength(curShots) ?? -1) : -1;
        checkField('screenshots.length', baseLen, curLen);
        if (baseShotsValid && curShotsValid && baseLen >= 0 && baseLen === curLen) {
          for (let s = 0; s < baseLen; s += 1) {
            const bHasOwn = Object.prototype.hasOwnProperty.call(baseShots, s);
            const cHasOwn = Object.prototype.hasOwnProperty.call(curShots, s);
            if (!bHasOwn || !cHasOwn) {
              continue;
            }
            const bEntry: unknown = baseShots[s];
            const cEntry: unknown = curShots[s];
            if (!isPlainObject(bEntry) || !isPlainObject(cEntry)) {
              continue;
            }
            const bKey = readOwnExactNonBlankString(bEntry, 'key');
            const cKey = readOwnExactNonBlankString(cEntry, 'key');
            if (bKey !== null && cKey !== null && bKey !== cKey) {
              addIssue(
                `run[${i}] screenshots[${s}].key mismatch: ${formatSafeValue(bKey)} vs ${formatSafeValue(cKey)}`,
              );
            }
            const bFrame = readOwnField(bEntry, 'frame');
            const cFrame = readOwnField(cEntry, 'frame');
            if (
              typeof bFrame === 'number' &&
              Number.isSafeInteger(bFrame) &&
              bFrame >= 0 &&
              typeof cFrame === 'number' &&
              Number.isSafeInteger(cFrame) &&
              cFrame >= 0 &&
              bFrame !== cFrame
            ) {
              addIssue(
                `run[${i}] screenshots[${s}].frame mismatch: ${bFrame} vs ${cFrame}`,
              );
            }
          }
        }
      }
    }
  }

  let hasZeroCombatLongTasks = false;
  let hasPositiveCombatLongTasks = false;
  let validCombatLongTaskRuns = 0;
  let minCombatLongTasks = Number.POSITIVE_INFINITY;
  let maxCombatLongTasks = Number.NEGATIVE_INFINITY;
  const combatLongTaskSummary: string[] = [];
  let validCombatMaxLongTaskRuns = 0;
  let minCombatMaxLongTaskMs = Number.POSITIVE_INFINITY;
  let maxCombatMaxLongTaskMs = Number.NEGATIVE_INFINITY;
  const combatMaxLongTaskSummary: string[] = [];
  const combatFpsValues: number[] = [];
  const combatFpsSummary: string[] = [];
  const combatRafP50Values: number[] = [];
  const combatRafP50Summary: string[] = [];
  const combatRafP95Values: number[] = [];
  const combatRafP95Summary: string[] = [];
  const combatRafP99Values: number[] = [];
  const combatRafP99Summary: string[] = [];
  let hasZeroCombatRafCount = false;
  let hasPositiveCombatRafCount = false;
  let positiveCombatRafCountRuns = 0;
  let minPositiveCombatRafCount = Number.POSITIVE_INFINITY;
  let maxPositiveCombatRafCount = Number.NEGATIVE_INFINITY;
  const combatRafCountSummary: string[] = [];
  for (let vi = 0; vi < validEntries.length; vi += 1) {
    const i = validEntries[vi]!.index;
    const perf = validEntries[vi]!.report.performance;
    const rawLongTasks = readOwnField(perf, 'combatLongTaskCount');
    if (isValidNonNegativeInt(rawLongTasks)) {
      validCombatLongTaskRuns += 1;
      safeAppendArray(combatLongTaskSummary, `run[${i}]=${rawLongTasks}`);
      if (rawLongTasks < minCombatLongTasks) minCombatLongTasks = rawLongTasks;
      if (rawLongTasks > maxCombatLongTasks) maxCombatLongTasks = rawLongTasks;
      if (rawLongTasks === 0) {
        hasZeroCombatLongTasks = true;
      } else {
        hasPositiveCombatLongTasks = true;
        const rawMaxLtMs = readOwnField(perf, 'combatMaxLongTaskMs');
        if (typeof rawMaxLtMs === 'number' && Number.isFinite(rawMaxLtMs) && rawMaxLtMs > 0) {
          validCombatMaxLongTaskRuns += 1;
          safeAppendArray(combatMaxLongTaskSummary, `run[${i}]=${rawMaxLtMs}ms`);
          if (rawMaxLtMs < minCombatMaxLongTaskMs) minCombatMaxLongTaskMs = rawMaxLtMs;
          if (rawMaxLtMs > maxCombatMaxLongTaskMs) maxCombatMaxLongTaskMs = rawMaxLtMs;
        }
      }
    }
    const rawCombatFps = readOwnField(perf, 'combatEffectiveFps');
    if (typeof rawCombatFps === 'number' && Number.isFinite(rawCombatFps) && rawCombatFps > 0) {
      safeAppendArray(combatFpsValues, rawCombatFps);
      safeAppendArray(combatFpsSummary, `run[${i}]=${rawCombatFps}`);
    }
    const rawCombatRaf = readOwnField(perf, 'combatRafDtMs');
    if (isPlainObject(rawCombatRaf)) {
      const rafCount = readOwnField(rawCombatRaf, 'count');
      const rafP50 = readOwnField(rawCombatRaf, 'p50');
      const rafP95 = readOwnField(rawCombatRaf, 'p95');
      const rafP99 = readOwnField(rawCombatRaf, 'p99');
      if (isValidNonNegativeInt(rafCount)) {
        safeAppendArray(combatRafCountSummary, `run[${i}]=${rafCount}`);
        if (rafCount === 0) {
          hasZeroCombatRafCount = true;
        } else {
          hasPositiveCombatRafCount = true;
          positiveCombatRafCountRuns += 1;
          if (rafCount < minPositiveCombatRafCount) minPositiveCombatRafCount = rafCount;
          if (rafCount > maxPositiveCombatRafCount) maxPositiveCombatRafCount = rafCount;
          if (typeof rafP50 === 'number' && Number.isFinite(rafP50) && rafP50 > 0) {
            safeAppendArray(combatRafP50Values, rafP50);
            safeAppendArray(combatRafP50Summary, `run[${i}]=${rafP50}ms`);
          }
          if (typeof rafP95 === 'number' && Number.isFinite(rafP95) && rafP95 > 0) {
            safeAppendArray(combatRafP95Values, rafP95);
            safeAppendArray(combatRafP95Summary, `run[${i}]=${rafP95}ms`);
          }
          if (typeof rafP99 === 'number' && Number.isFinite(rafP99) && rafP99 > 0) {
            safeAppendArray(combatRafP99Values, rafP99);
            safeAppendArray(combatRafP99Summary, `run[${i}]=${rafP99}ms`);
          }
        }
      }
    }
  }
  if (hasZeroCombatLongTasks && hasPositiveCombatLongTasks) {
    addIssue(
      `performance.combatLongTaskCount mismatch across runs (mixes 0 and >0 long tasks: ${combatLongTaskSummary.join(', ')})`,
    );
  } else if (!hasZeroCombatLongTasks && hasPositiveCombatLongTasks) {
    // [R92-5] Quantified drift guards when all runs exhibit positive combat long tasks
    if (
      validCombatLongTaskRuns >= 2 &&
      maxCombatLongTasks - minCombatLongTasks >= 5 &&
      maxCombatLongTasks >= 3 * Math.max(1, minCombatLongTasks)
    ) {
      addIssue(
        `performance.combatLongTaskCount divergence across runs: min=${minCombatLongTasks}, max=${maxCombatLongTasks} (delta=${maxCombatLongTasks - minCombatLongTasks} >= 5, ratio=${roundMetric(maxCombatLongTasks / Math.max(1, minCombatLongTasks), 2)}x >= 3x; ${combatLongTaskSummary.join(', ')})`,
      );
    }
    if (
      validCombatMaxLongTaskRuns >= 2 &&
      minCombatMaxLongTaskMs > 0 &&
      maxCombatMaxLongTaskMs / minCombatMaxLongTaskMs > 2.5 + 1e-9 &&
      maxCombatMaxLongTaskMs - minCombatMaxLongTaskMs >= 50
    ) {
      addIssue(
        `performance.combatMaxLongTaskMs divergence across runs: min=${minCombatMaxLongTaskMs}ms, max=${maxCombatMaxLongTaskMs}ms (ratio=${roundMetric(maxCombatMaxLongTaskMs / minCombatMaxLongTaskMs, 2)}x > 2.5x, delta=${roundMetric(maxCombatMaxLongTaskMs - minCombatMaxLongTaskMs, 2)}ms >= 50ms; ${combatMaxLongTaskSummary.join(', ')})`,
      );
    }
  }
  // [R92-5] Quantified pacing/throughput divergence guard on combatEffectiveFps & combatRafDtMs.p50
  if (combatFpsValues.length >= 2) {
    let minFps = combatFpsValues[0]!;
    let maxFps = combatFpsValues[0]!;
    let meanFps = 0;
    for (let i = 0; i < combatFpsValues.length; i += 1) {
      const v = combatFpsValues[i]!;
      if (v < minFps) minFps = v;
      if (v > maxFps) maxFps = v;
      const delta = v - meanFps;
      meanFps += Number.isFinite(delta) ? delta / (i + 1) : v / (i + 1) - meanFps / (i + 1);
    }
    const fpsDiff = maxFps - minFps;
    const fpsSpreadRatio =
      Number.isFinite(meanFps) && meanFps > 0
        ? Number.isFinite(fpsDiff)
          ? fpsDiff / meanFps
          : maxFps / meanFps - minFps / meanFps
        : Number.POSITIVE_INFINITY;
    if (
      !Number.isFinite(fpsSpreadRatio) ||
      fpsSpreadRatio > MAX_COMPARABLE_COMBAT_FPS_SPREAD_RATIO + 1e-9
    ) {
      addIssue(
        `performance.combatEffectiveFps divergence across runs: min=${roundMetric(minFps, 2)}, max=${roundMetric(maxFps, 2)}, mean=${roundMetric(meanFps, 2)} (spread=${roundMetric(fpsSpreadRatio * 100, 1)}% > ${Math.round(MAX_COMPARABLE_COMBAT_FPS_SPREAD_RATIO * 100)}%; ${combatFpsSummary.join(', ')})`,
      );
    }
  }
  if (hasZeroCombatRafCount && hasPositiveCombatRafCount) {
    addIssue(
      `performance.combatRafDtMs.count mismatch across runs (mixes 0 and >0 samples: ${combatRafCountSummary.join(', ')})`,
    );
  }
  // [R101-4] Reject extreme positive combatRafDtMs.count disparity across runs
  if (
    positiveCombatRafCountRuns >= 2 &&
    minPositiveCombatRafCount > 0 &&
    maxPositiveCombatRafCount / minPositiveCombatRafCount >
      MAX_COMPARABLE_COMBAT_RAF_COUNT_RATIO + 1e-9
  ) {
    addIssue(
      `performance.combatRafDtMs.count divergence across runs: min=${minPositiveCombatRafCount}, max=${maxPositiveCombatRafCount} (ratio=${roundMetric(maxPositiveCombatRafCount / minPositiveCombatRafCount, 2)}x > ${MAX_COMPARABLE_COMBAT_RAF_COUNT_RATIO}x; ${combatRafCountSummary.join(', ')})`,
    );
  }
  if (combatRafP50Values.length >= 2) {
    let minRafP50 = combatRafP50Values[0]!;
    let maxRafP50 = combatRafP50Values[0]!;
    let meanRafP50 = 0;
    for (let i = 0; i < combatRafP50Values.length; i += 1) {
      const v = combatRafP50Values[i]!;
      if (v < minRafP50) minRafP50 = v;
      if (v > maxRafP50) maxRafP50 = v;
      const delta = v - meanRafP50;
      meanRafP50 += Number.isFinite(delta) ? delta / (i + 1) : v / (i + 1) - meanRafP50 / (i + 1);
    }
    const rafP50Diff = maxRafP50 - minRafP50;
    const rafP50SpreadRatio =
      Number.isFinite(meanRafP50) && meanRafP50 > 0
        ? Number.isFinite(rafP50Diff)
          ? rafP50Diff / meanRafP50
          : maxRafP50 / meanRafP50 - minRafP50 / meanRafP50
        : Number.POSITIVE_INFINITY;
    if (
      !Number.isFinite(rafP50SpreadRatio) ||
      rafP50SpreadRatio > MAX_COMPARABLE_COMBAT_RAF_P50_SPREAD_RATIO + 1e-9
    ) {
      addIssue(
        `performance.combatRafDtMs.p50 divergence across runs: min=${roundMetric(minRafP50, 3)}ms, max=${roundMetric(maxRafP50, 3)}ms, mean=${roundMetric(meanRafP50, 3)}ms (spread=${roundMetric(rafP50SpreadRatio * 100, 1)}% > ${Math.round(MAX_COMPARABLE_COMBAT_RAF_P50_SPREAD_RATIO * 100)}%; ${combatRafP50Summary.join(', ')})`,
      );
    }
  }
  // [R101-4] Reject severe sub-50ms compositor/vsync stutter divergence on combatRafDtMs.p95 / p99
  const checkCombatRafTailDivergence = (
    metricName: 'p95' | 'p99',
    values: readonly number[],
    summary: readonly string[],
    minDeltaMs: number,
  ): void => {
    if (values.length < 2) {
      return;
    }
    let minVal = values[0]!;
    let maxVal = values[0]!;
    for (let i = 1; i < values.length; i += 1) {
      const v = values[i]!;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
    const deltaMs = maxVal - minVal;
    const denomMs = Math.max(minVal, MIN_COMPARABLE_COMBAT_RAF_TAIL_DENOM_MS);
    const ratio = maxVal / denomMs;
    if (
      !Number.isFinite(deltaMs) ||
      !Number.isFinite(ratio) ||
      (deltaMs >= minDeltaMs - 1e-9 && ratio >= MAX_COMPARABLE_COMBAT_RAF_TAIL_RATIO - 1e-9)
    ) {
      addIssue(
        `performance.combatRafDtMs.${metricName} divergence across runs: min=${roundMetric(minVal, 3)}ms, max=${roundMetric(maxVal, 3)}ms (delta=${roundMetric(deltaMs, 3)}ms >= ${minDeltaMs}ms, ratio=${roundMetric(ratio, 2)}x >= ${MAX_COMPARABLE_COMBAT_RAF_TAIL_RATIO}x; ${summary.join(', ')})`,
      );
    }
  };
  checkCombatRafTailDivergence(
    'p95',
    combatRafP95Values,
    combatRafP95Summary,
    MIN_COMPARABLE_COMBAT_RAF_P95_DELTA_MS,
  );
  checkCombatRafTailDivergence(
    'p99',
    combatRafP99Values,
    combatRafP99Summary,
    MIN_COMPARABLE_COMBAT_RAF_P99_DELTA_MS,
  );

  const sampleCap = validEntries.length > 8 ? validEntries.length : 8;
  const p50Buf = new Float64Array(sampleCap);
  const p95Buf = new Float64Array(sampleCap);
  const p99Buf = new Float64Array(sampleCap);
  const simP50Buf = new Float64Array(sampleCap);
  const simP95Buf = new Float64Array(sampleCap);
  const simP99Buf = new Float64Array(sampleCap);
  let p50Count = 0;
  let p95Count = 0;
  let p99Count = 0;
  let simP50Count = 0;
  let simP95Count = 0;
  let simP99Count = 0;
  for (let vi = 0; vi < validEntries.length; vi += 1) {
    const report = validEntries[vi]!.report;
    const cfw = readOwnField(report.performance, 'combatFrameWorkMs');
    if (isPlainSubRecord(cfw)) {
      const p50 = readOwnField(cfw, 'p50');
      const p95 = readOwnField(cfw, 'p95');
      const p99 = readOwnField(cfw, 'p99');
      if (typeof p50 === 'number' && Number.isFinite(p50)) {
        p50Buf[p50Count] = p50;
        p50Count += 1;
      }
      if (typeof p95 === 'number' && Number.isFinite(p95)) {
        p95Buf[p95Count] = p95;
        p95Count += 1;
      }
      if (typeof p99 === 'number' && Number.isFinite(p99)) {
        p99Buf[p99Count] = p99;
        p99Count += 1;
      }
    }

    const simActive = readOwnField(report.performance, 'simActiveCombatFrameWorkMs');
    if (isPlainSubRecord(simActive)) {
      const simCount = readOwnField(simActive, 'count');
      if (typeof simCount === 'number' && Number.isInteger(simCount) && simCount === 0) {
        // 100% hitstop-frozen run has no sim-active frames; omit rather than pushing 0
      } else {
        const simP50 = readOwnField(simActive, 'p50');
        const simP95 = readOwnField(simActive, 'p95');
        const simP99 = readOwnField(simActive, 'p99');
        if (typeof simP50 === 'number' && Number.isFinite(simP50)) {
          simP50Buf[simP50Count] = simP50;
          simP50Count += 1;
        }
        if (typeof simP95 === 'number' && Number.isFinite(simP95)) {
          simP95Buf[simP95Count] = simP95;
          simP95Count += 1;
        }
        if (typeof simP99 === 'number' && Number.isFinite(simP99)) {
          simP99Buf[simP99Count] = simP99;
          simP99Count += 1;
        }
      }
    }
  }
  const combatSpread = evaluateFloat64MultiRunSpread(p50Buf, p50Count, thresholds.p50);
  const combatP95Spread = evaluateFloat64MultiRunSpread(p95Buf, p95Count, thresholds.p95);
  const combatP99Spread = evaluateFloat64MultiRunSpread(p99Buf, p99Count, thresholds.p99);
  const simActiveSpread = evaluateFloat64MultiRunSpread(simP50Buf, simP50Count, thresholds.p50);
  const simActiveP95Spread = evaluateFloat64MultiRunSpread(simP95Buf, simP95Count, thresholds.p95);
  const simActiveP99Spread = evaluateFloat64MultiRunSpread(simP99Buf, simP99Count, thresholds.p99);
  // [R63-8 / R66-2] Keep combatFrameWorkMs spread & tailSpread.p95/p99 flags independent of
  // simActiveSpread / simActiveTailSpread; aggregate warnings live on p50HighVarianceWarning
  // and tailHighVarianceWarning so callers can distinguish the exact source.
  const p50HighVarianceWarning =
    combatSpread.highVarianceWarning || simActiveSpread.highVarianceWarning;
  const tailHighVarianceWarning =
    combatP95Spread.highVarianceWarning ||
    combatP99Spread.highVarianceWarning ||
    simActiveP95Spread.highVarianceWarning ||
    simActiveP99Spread.highVarianceWarning;
  return {
    comparable: issues.length === 0,
    issues,
    spread: combatSpread,
    p50HighVarianceWarning,
    tailHighVarianceWarning,
    thresholds,
    simActiveSpread,
    tailSpread: {
      p95: combatP95Spread,
      p99: combatP99Spread,
    },
    simActiveTailSpread: {
      p95: simActiveP95Spread,
      p99: simActiveP99Spread,
    },
  };
}

/**
 * Computes heap start/peak/end MB and linear-regression leak slope (MB per 1,000 frames)
 * over either CDP heap timeline samples or periodic frame-60 `performance.memory` samples.
 */
export function computeHeapSummary(
  samples: readonly Pick<CdpHeapTimelineSample, 'frame' | 'usedMb'>[] | readonly number[],
): HeapSummary {
  if (!isSafePlainArray(samples)) {
    return {
      startMb: null,
      peakMb: null,
      endMb: null,
      slopeMbPer1kFrames: null,
    };
  }
  const points: Array<{ readonly frame: number; readonly usedMb: number }> = [];
  for (let i = 0; i < samples.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(samples, i)) {
      continue;
    }
    const entry: unknown = samples[i];
    if (typeof entry === 'number') {
      if (Number.isFinite(entry)) {
        safeAppendArray(points, { frame: (i + 1) * 60, usedMb: entry });
      }
    } else if (isPlainObject(entry)) {
      const frame = readOwnField(entry, 'frame');
      const usedMb = readOwnField(entry, 'usedMb');
      if (
        typeof frame === 'number' &&
        Number.isFinite(frame) &&
        typeof usedMb === 'number' &&
        Number.isFinite(usedMb)
      ) {
        safeAppendArray(points, { frame, usedMb });
      }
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

  points.sort((a, b) => a.frame - b.frame);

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
    slopeMbPer1kFrames =
      Number.isFinite(num) && Number.isFinite(den) && den > 0
        ? roundMetric((num / den) * 1000, 3)
        : 0;
  }

  return {
    startMb: roundMetric(first.usedMb, 3),
    peakMb: roundMetric(peakMb, 3),
    endMb: roundMetric(last.usedMb, 3),
    slopeMbPer1kFrames,
  };
}

function compareThrottleTierFrames(
  field: string,
  a: unknown,
  b: unknown,
): readonly DeterminismMismatch[] {
  const aIsArr = isSafePlainArray(a);
  const bIsArr = isSafePlainArray(b);
  if (!aIsArr || !bIsArr) {
    return [
      {
        field,
        run1: aIsArr ? a : `<non-array:${formatSafeValue(a)}>`,
        run2: bIsArr ? b : `<non-array:${formatSafeValue(b)}>`,
      },
    ];
  }
  if (a.length !== 4 || b.length !== 4) {
    return [
      {
        field: `${field}.length`,
        run1: a.length,
        run2: b.length,
      },
    ];
  }
  const mismatches: DeterminismMismatch[] = [];
  for (let t = 0; t < 4; t += 1) {
    const aHasOwn = Object.prototype.hasOwnProperty.call(a, t);
    const bHasOwn = Object.prototype.hasOwnProperty.call(b, t);
    if (!aHasOwn || !bHasOwn) {
      safeAppendArray(mismatches, {
        field: `${field}[${t}]`,
        run1: aHasOwn ? formatSafeValue(a[t]) : '<sparse-hole>',
        run2: bHasOwn ? formatSafeValue(b[t]) : '<sparse-hole>',
      });
      continue;
    }
    const v1: unknown = a[t];
    const v2: unknown = b[t];
    const v1Valid = isValidNonNegativeInt(v1);
    const v2Valid = isValidNonNegativeInt(v2);
    if (!v1Valid || !v2Valid) {
      safeAppendArray(mismatches, {
        field: `${field}[${t}]`,
        run1: v1Valid ? v1 : `<invalid:${formatSafeValue(v1)}>`,
        run2: v2Valid ? v2 : `<invalid:${formatSafeValue(v2)}>`,
      });
      continue;
    }
    if (v1 !== v2) {
      safeAppendArray(mismatches, {
        field: `${field}[${t}]`,
        run1: v1,
        run2: v2,
      });
    }
  }
  return mismatches;
}

function compareUpgradePicks(
  a: readonly UpgradePickRecord[] | null | undefined,
  b: readonly UpgradePickRecord[] | null | undefined,
  boundsA?: UpgradePickValidationBounds,
  boundsB?: UpgradePickValidationBounds,
): readonly DeterminismMismatch[] {
  const aIsArr = isSafePlainArray(a);
  const bIsArr = isSafePlainArray(b);
  if (!aIsArr || !bIsArr) {
    return [
      {
        field: 'upgradesPicked',
        run1: aIsArr ? a : `<non-array:${formatSafeValue(a)}>`,
        run2: bIsArr ? b : `<non-array:${formatSafeValue(b)}>`,
      },
    ];
  }
  const mismatches: DeterminismMismatch[] = [];
  if (a.length !== b.length) {
    safeAppendArray(mismatches, {
      field: 'upgradesPicked.length',
      run1: a.length,
      run2: b.length,
    });
    return mismatches;
  }
  const isTrimmedNonEmpty = (v: unknown): boolean =>
    typeof v === 'string' && v.trim().length > 0 && v === v.trim();
  let prevFrameA: number | null = null;
  let prevFrameB: number | null = null;
  let prevTickA: number | null = null;
  let prevTickB: number | null = null;
  let prevTideA: number | null = null;
  let prevTideB: number | null = null;

  const checkPickField = (
    path: string,
    left: Record<string, unknown>,
    right: Record<string, unknown>,
    key: keyof UpgradePickRecord,
    validateLeft: (v: unknown) => boolean,
    validateRight: (v: unknown) => boolean,
  ): void => {
    const leftHasOwn = Object.prototype.hasOwnProperty.call(left, key);
    const rightHasOwn = Object.prototype.hasOwnProperty.call(right, key);
    if (!leftHasOwn || !rightHasOwn) {
      safeAppendArray(mismatches, {
        field: `${path}.${key}`,
        run1: leftHasOwn ? left[key] : '<missing>',
        run2: rightHasOwn ? right[key] : '<missing>',
      });
      return;
    }
    const lv = left[key];
    const rv = right[key];
    const lValid = validateLeft(lv);
    const rValid = validateRight(rv);
    if (!lValid || !rValid) {
      safeAppendArray(mismatches, {
        field: `${path}.${key}`,
        run1: lValid ? lv : `<invalid:${formatSafeValue(lv)}>`,
        run2: rValid ? rv : `<invalid:${formatSafeValue(rv)}>`,
      });
      return;
    }
    if (lv !== rv) {
      safeAppendArray(mismatches, {
        field: `${path}.${key}`,
        run1: lv,
        run2: rv,
      });
    }
  };

  for (let i = 0; i < a.length; i += 1) {
    const aHasOwn = Object.prototype.hasOwnProperty.call(a, i);
    const bHasOwn = Object.prototype.hasOwnProperty.call(b, i);
    if (!aHasOwn || !bHasOwn) {
      safeAppendArray(mismatches, {
        field: `upgradesPicked[${i}]`,
        run1: aHasOwn ? formatSafeValue(a[i]) : '<sparse-hole>',
        run2: bHasOwn ? formatSafeValue(b[i]) : '<sparse-hole>',
      });
      continue;
    }
    const left: unknown = a[i];
    const right: unknown = b[i];
    if (!isPlainObject(left) || !isPlainObject(right)) {
      safeAppendArray(mismatches, {
        field: `upgradesPicked[${i}]`,
        run1: isPlainObject(left) ? left : `<non-object:${formatSafeValue(left)}>`,
        run2: isPlainObject(right) ? right : `<non-object:${formatSafeValue(right)}>`,
      });
      continue;
    }
    const path = `upgradesPicked[${i}]`;
    checkPickField(
      path,
      left,
      right,
      'frame',
      (v) => {
        if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) return false;
        if (boundsA !== undefined && boundsA.maxFrame !== null && v > boundsA.maxFrame) return false;
        if (prevFrameA !== null && v < prevFrameA) return false;
        prevFrameA = v;
        return true;
      },
      (v) => {
        if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) return false;
        if (boundsB !== undefined && boundsB.maxFrame !== null && v > boundsB.maxFrame) return false;
        if (prevFrameB !== null && v < prevFrameB) return false;
        prevFrameB = v;
        return true;
      },
    );
    checkPickField(
      path,
      left,
      right,
      'tick',
      (v) => {
        if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) return false;
        if (boundsA !== undefined && boundsA.maxTick !== null && v > boundsA.maxTick) return false;
        if (prevTickA !== null && v < prevTickA) return false;
        prevTickA = v;
        return true;
      },
      (v) => {
        if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) return false;
        if (boundsB !== undefined && boundsB.maxTick !== null && v > boundsB.maxTick) return false;
        if (prevTickB !== null && v < prevTickB) return false;
        prevTickB = v;
        return true;
      },
    );
    checkPickField(
      path,
      left,
      right,
      'tide',
      (v) => {
        if (
          typeof v !== 'number' ||
          !Number.isSafeInteger(v) ||
          v < 1 ||
          v > MAX_ENDLESS_TIDE_CAP
        ) {
          return false;
        }
        if (boundsA !== undefined) {
          if (v < boundsA.minTide) return false;
          if (boundsA.maxTide !== null && v > boundsA.maxTide) return false;
        }
        if (prevTideA !== null && v < prevTideA) return false;
        prevTideA = v;
        return true;
      },
      (v) => {
        if (
          typeof v !== 'number' ||
          !Number.isSafeInteger(v) ||
          v < 1 ||
          v > MAX_ENDLESS_TIDE_CAP
        ) {
          return false;
        }
        if (boundsB !== undefined) {
          if (v < boundsB.minTide) return false;
          if (boundsB.maxTide !== null && v > boundsB.maxTide) return false;
        }
        if (prevTideB !== null && v < prevTideB) return false;
        prevTideB = v;
        return true;
      },
    );
    checkPickField(
      path,
      left,
      right,
      'slotIndex',
      (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 3,
      (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 3,
    );
    checkPickField(
      path,
      left,
      right,
      'draftKind',
      (v) => v === 'rule_card' || v === 'field_tuning',
      (v) => v === 'rule_card' || v === 'field_tuning',
    );
    checkPickField(path, left, right, 'cardId', isTrimmedNonEmpty, isTrimmedNonEmpty);
    checkPickField(path, left, right, 'cardName', isTrimmedNonEmpty, isTrimmedNonEmpty);
  }
  return mismatches;
}

function compareNumberMap(
  prefix: string,
  a: Readonly<Record<string, number>> | null | undefined,
  b: Readonly<Record<string, number>> | null | undefined,
): readonly DeterminismMismatch[] {
  const aObj = isPlainObject(a) ? a : null;
  const bObj = isPlainObject(b) ? b : null;
  if (aObj === null || bObj === null) {
    return [
      {
        field: prefix,
        run1: aObj !== null ? aObj : `<non-object:${formatSafeValue(a)}>`,
        run2: bObj !== null ? bObj : `<non-object:${formatSafeValue(b)}>`,
      },
    ];
  }
  const mismatches: DeterminismMismatch[] = [];
  const allKeys = Array.from(new Set([...Object.keys(aObj), ...Object.keys(bObj)])).sort((x, y) => {
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny) && nx !== ny) {
      return nx - ny;
    }
    return x.localeCompare(y);
  });
  for (let i = 0; i < allKeys.length; i += 1) {
    const key = allKeys[i]!;
    const aHasOwn = Object.prototype.hasOwnProperty.call(aObj, key);
    const bHasOwn = Object.prototype.hasOwnProperty.call(bObj, key);
    const aVal: unknown = aHasOwn ? aObj[key] : undefined;
    const bVal: unknown = bHasOwn ? bObj[key] : undefined;
    const aValid = aHasOwn && typeof aVal === 'number' && Number.isFinite(aVal);
    const bValid = bHasOwn && typeof bVal === 'number' && Number.isFinite(bVal);
    if (!aHasOwn || !bHasOwn) {
      safeAppendArray(mismatches, {
        field: `${prefix}.${key}`,
        run1: aHasOwn ? (aValid ? aVal : `<invalid:${formatSafeValue(aVal)}>`) : null,
        run2: bHasOwn ? (bValid ? bVal : `<invalid:${formatSafeValue(bVal)}>`) : null,
      });
      continue;
    }
    if (!aValid || !bValid) {
      safeAppendArray(mismatches, {
        field: `${prefix}.${key}`,
        run1: aValid ? aVal : `<invalid:${formatSafeValue(aVal)}>`,
        run2: bValid ? bVal : `<invalid:${formatSafeValue(bVal)}>`,
      });
      continue;
    }
    if (aVal !== bVal) {
      safeAppendArray(mismatches, {
        field: `${prefix}.${key}`,
        run1: aVal,
        run2: bVal,
      });
    }
  }
  return mismatches;
}

function compareBossEncounters(
  a: readonly BossEncounterRecord[] | null | undefined,
  b: readonly BossEncounterRecord[] | null | undefined,
): readonly DeterminismMismatch[] {
  const aIsArr = isSafePlainArray(a);
  const bIsArr = isSafePlainArray(b);
  if (!aIsArr || !bIsArr) {
    return [
      {
        field: 'bossEncounters',
        run1: aIsArr ? a : `<non-array:${formatSafeValue(a)}>`,
        run2: bIsArr ? b : `<non-array:${formatSafeValue(b)}>`,
      },
    ];
  }
  const mismatches: DeterminismMismatch[] = [];
  if (a.length !== b.length) {
    safeAppendArray(mismatches, {
      field: 'bossEncounters.length',
      run1: a.length,
      run2: b.length,
    });
    return mismatches;
  }
  const isBossTide = (v: unknown): boolean =>
    isValidSafeNonNegativeInt(v) && v >= 1 && v <= MAX_ENDLESS_TIDE_CAP;
  const isNonNegSafeInt = (v: unknown): boolean => isValidSafeNonNegativeInt(v);
  const isBool = (v: unknown): boolean => typeof v === 'boolean';
  const isUnitRatio = (v: unknown): boolean =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  const isPositiveSafeInt = (v: unknown): boolean => isValidSafeNonNegativeInt(v) && v >= 1;
  const defeatedTickValidatorFor =
    (defeatedVal: unknown, firstSeenVal: unknown) =>
    (v: unknown): boolean =>
      defeatedVal === false
        ? v === null
        : defeatedVal === true
          ? isValidSafeNonNegativeInt(v) &&
            (!isValidSafeNonNegativeInt(firstSeenVal) || v >= firstSeenVal)
          : v === null || isValidSafeNonNegativeInt(v);

  let prevTideA: number | null = null;
  let prevTideB: number | null = null;
  let prevFirstSeenA: number | null = null;
  let prevFirstSeenB: number | null = null;
  let prevEndTickA: number | null = null;
  let prevEndTickB: number | null = null;

  for (let i = 0; i < a.length; i += 1) {
    const aHasOwn = Object.prototype.hasOwnProperty.call(a, i);
    const bHasOwn = Object.prototype.hasOwnProperty.call(b, i);
    if (!aHasOwn || !bHasOwn) {
      safeAppendArray(mismatches, {
        field: `bossEncounters[${i}]`,
        run1: aHasOwn ? formatSafeValue(a[i]) : '<sparse-hole>',
        run2: bHasOwn ? formatSafeValue(b[i]) : '<sparse-hole>',
      });
      continue;
    }
    const left: unknown = a[i];
    const right: unknown = b[i];
    if (!isStrictPlainObject(left) || !isStrictPlainObject(right)) {
      safeAppendArray(mismatches, {
        field: `bossEncounters[${i}]`,
        run1: isStrictPlainObject(left) ? left : `<non-object:${formatSafeValue(left)}>`,
        run2: isStrictPlainObject(right) ? right : `<non-object:${formatSafeValue(right)}>`,
      });
      continue;
    }
    const path = `bossEncounters[${i}]`;
    const leftTide = readOwnField(left, 'tide');
    const rightTide = readOwnField(right, 'tide');
    const leftFirstSeen = readOwnField(left, 'firstSeenTick');
    const rightFirstSeen = readOwnField(right, 'firstSeenTick');
    const leftDefeated = readOwnField(left, 'defeated');
    const rightDefeated = readOwnField(right, 'defeated');
    const leftDefeatedTick = readOwnField(left, 'defeatedTick');
    const rightDefeatedTick = readOwnField(right, 'defeatedTick');

    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'tide',
      (v) => isBossTide(v) && (prevTideA === null || (v as number) > prevTideA),
      (v) => isBossTide(v) && (prevTideB === null || (v as number) > prevTideB),
    );
    if (isBossTide(leftTide) && (prevTideA === null || (leftTide as number) > prevTideA)) {
      prevTideA = leftTide as number;
    }
    if (isBossTide(rightTide) && (prevTideB === null || (rightTide as number) > prevTideB)) {
      prevTideB = rightTide as number;
    }

    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'displayName',
      isValidExactTrimmedNonEmptyString,
    );
    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'firstSeenTick',
      (v) =>
        isNonNegSafeInt(v) &&
        (prevFirstSeenA === null || (v as number) >= prevFirstSeenA) &&
        (prevEndTickA === null || (v as number) >= prevEndTickA),
      (v) =>
        isNonNegSafeInt(v) &&
        (prevFirstSeenB === null || (v as number) >= prevFirstSeenB) &&
        (prevEndTickB === null || (v as number) >= prevEndTickB),
    );
    if (
      isNonNegSafeInt(leftFirstSeen) &&
      (prevFirstSeenA === null || (leftFirstSeen as number) >= prevFirstSeenA)
    ) {
      prevFirstSeenA = leftFirstSeen as number;
    }
    if (
      isNonNegSafeInt(rightFirstSeen) &&
      (prevFirstSeenB === null || (rightFirstSeen as number) >= prevFirstSeenB)
    ) {
      prevFirstSeenB = rightFirstSeen as number;
    }

    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'defeatedTick',
      defeatedTickValidatorFor(leftDefeated, leftFirstSeen),
      defeatedTickValidatorFor(rightDefeated, rightFirstSeen),
    );
    const leftEndCandidate =
      leftDefeated === true && isNonNegSafeInt(leftDefeatedTick)
        ? Math.max(isNonNegSafeInt(leftFirstSeen) ? (leftFirstSeen as number) : 0, leftDefeatedTick as number)
        : isNonNegSafeInt(leftFirstSeen)
          ? (leftFirstSeen as number)
          : null;
    if (leftEndCandidate !== null && (prevEndTickA === null || leftEndCandidate >= prevEndTickA)) {
      prevEndTickA = leftEndCandidate;
    }
    const rightEndCandidate =
      rightDefeated === true && isNonNegSafeInt(rightDefeatedTick)
        ? Math.max(isNonNegSafeInt(rightFirstSeen) ? (rightFirstSeen as number) : 0, rightDefeatedTick as number)
        : isNonNegSafeInt(rightFirstSeen)
          ? (rightFirstSeen as number)
          : null;
    if (rightEndCandidate !== null && (prevEndTickB === null || rightEndCandidate >= prevEndTickB)) {
      prevEndTickB = rightEndCandidate;
    }

    compareOwnValidatedField(mismatches, path, left, right, 'defeated', isBool);
    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'minHpRatio',
      (v) => isUnitRatio(v) && (leftDefeated !== true || v === 0),
      (v) => isUnitRatio(v) && (rightDefeated !== true || v === 0),
    );
    compareOwnValidatedField(mismatches, path, left, right, 'maxFormSeen', isPositiveSafeInt);
  }
  return mismatches;
}

function compareTideTimeline(
  a: readonly TideTimelineEntry[] | null | undefined,
  b: readonly TideTimelineEntry[] | null | undefined,
): readonly DeterminismMismatch[] {
  const aIsArr = isSafePlainArray(a);
  const bIsArr = isSafePlainArray(b);
  if (!aIsArr || !bIsArr) {
    return [
      {
        field: 'tideTimeline',
        run1: aIsArr ? a : `<non-array:${formatSafeValue(a)}>`,
        run2: bIsArr ? b : `<non-array:${formatSafeValue(b)}>`,
      },
    ];
  }
  const mismatches: DeterminismMismatch[] = [];
  if (a.length !== b.length) {
    safeAppendArray(mismatches, {
      field: 'tideTimeline.length',
      run1: a.length,
      run2: b.length,
    });
    return mismatches;
  }
  const isTlTide = (v: unknown): boolean =>
    isValidSafeNonNegativeInt(v) && v >= 1 && v <= MAX_ENDLESS_TIDE_CAP;
  const isNonNegSafeInt = (v: unknown): boolean => isValidSafeNonNegativeInt(v);
  const isNonNegFinite = (v: unknown): boolean =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0;

  let prevTideA: number | null = null;
  let prevTideB: number | null = null;
  let prevEndTickA: number | null = null;
  let prevEndTickB: number | null = null;

  for (let i = 0; i < a.length; i += 1) {
    const aHasOwn = Object.prototype.hasOwnProperty.call(a, i);
    const bHasOwn = Object.prototype.hasOwnProperty.call(b, i);
    if (!aHasOwn || !bHasOwn) {
      safeAppendArray(mismatches, {
        field: `tideTimeline[${i}]`,
        run1: aHasOwn ? formatSafeValue(a[i]) : '<sparse-hole>',
        run2: bHasOwn ? formatSafeValue(b[i]) : '<sparse-hole>',
      });
      continue;
    }
    const left: unknown = a[i];
    const right: unknown = b[i];
    if (!isStrictPlainObject(left) || !isStrictPlainObject(right)) {
      safeAppendArray(mismatches, {
        field: `tideTimeline[${i}]`,
        run1: isStrictPlainObject(left) ? left : `<non-object:${formatSafeValue(left)}>`,
        run2: isStrictPlainObject(right) ? right : `<non-object:${formatSafeValue(right)}>`,
      });
      continue;
    }
    const path = `tideTimeline[${i}]`;
    const leftTide = readOwnField(left, 'tide');
    const rightTide = readOwnField(right, 'tide');
    const leftStartTick = readOwnField(left, 'startTick');
    const rightStartTick = readOwnField(right, 'startTick');
    const leftEndTick = readOwnField(left, 'endTick');
    const rightEndTick = readOwnField(right, 'endTick');
    const leftHpStart = readOwnField(left, 'hpStart');
    const rightHpStart = readOwnField(right, 'hpStart');
    const leftHpEnd = readOwnField(left, 'hpEnd');
    const rightHpEnd = readOwnField(right, 'hpEnd');
    const leftCombat = readOwnField(left, 'combatFrames');
    const rightCombat = readOwnField(right, 'combatFrames');
    const leftRedline = readOwnField(left, 'redlineFrames');
    const rightRedline = readOwnField(right, 'redlineFrames');

    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'tide',
      (v) => isTlTide(v) && (prevTideA === null || (v as number) > prevTideA),
      (v) => isTlTide(v) && (prevTideB === null || (v as number) > prevTideB),
    );
    if (isTlTide(leftTide) && (prevTideA === null || (leftTide as number) > prevTideA)) {
      prevTideA = leftTide as number;
    }
    if (isTlTide(rightTide) && (prevTideB === null || (rightTide as number) > prevTideB)) {
      prevTideB = rightTide as number;
    }

    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'startTick',
      (v) => isNonNegSafeInt(v) && (prevEndTickA === null || (v as number) >= prevEndTickA),
      (v) => isNonNegSafeInt(v) && (prevEndTickB === null || (v as number) >= prevEndTickB),
    );
    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'endTick',
      (v) => isNonNegSafeInt(v) && (!isNonNegSafeInt(leftStartTick) || (v as number) >= (leftStartTick as number)),
      (v) => isNonNegSafeInt(v) && (!isNonNegSafeInt(rightStartTick) || (v as number) >= (rightStartTick as number)),
    );
    if (isNonNegSafeInt(leftEndTick) && (prevEndTickA === null || (leftEndTick as number) > prevEndTickA)) {
      prevEndTickA = leftEndTick as number;
    }
    if (isNonNegSafeInt(rightEndTick) && (prevEndTickB === null || (rightEndTick as number) > prevEndTickB)) {
      prevEndTickB = rightEndTick as number;
    }

    compareOwnValidatedField(mismatches, path, left, right, 'hpStart', isNonNegFinite);
    compareOwnValidatedField(mismatches, path, left, right, 'hpEnd', isNonNegFinite);
    const hpLostValidatorFor =
      (hpS: unknown, hpE: unknown) =>
      (v: unknown): boolean => {
        if (!isNonNegFinite(v)) {
          return false;
        }
        if (isNonNegFinite(hpS) && isNonNegFinite(hpE)) {
          const drop = (hpS as number) - (hpE as number);
          if (!Number.isFinite(drop) || roundMetric(drop - (v as number), 6) > 0.02) {
            return false;
          }
        }
        return true;
      };
    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'hpLost',
      hpLostValidatorFor(leftHpStart, leftHpEnd),
      hpLostValidatorFor(rightHpStart, rightHpEnd),
    );
    compareOwnValidatedField(mismatches, path, left, right, 'killsInTide', isNonNegSafeInt);
    compareOwnValidatedField(mismatches, path, left, right, 'overheatsInTide', isNonNegSafeInt);
    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'peakConcurrent',
      (v) => isNonNegSafeInt(v) && (leftCombat !== 0 || v === 0),
      (v) => isNonNegSafeInt(v) && (rightCombat !== 0 || v === 0),
    );
    compareOwnValidatedField(mismatches, path, left, right, 'combatFrames', isNonNegSafeInt);
    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'redlineFrames',
      (v) => isNonNegSafeInt(v) && (!isNonNegSafeInt(leftCombat) || (v as number) <= (leftCombat as number)),
      (v) => isNonNegSafeInt(v) && (!isNonNegSafeInt(rightCombat) || (v as number) <= (rightCombat as number)),
    );
    compareOwnValidatedField(
      mismatches,
      path,
      left,
      right,
      'overheatedFrames',
      (v) =>
        isNonNegSafeInt(v) &&
        (!isNonNegSafeInt(leftCombat) ||
          ((v as number) <= (leftCombat as number) &&
            (!isNonNegSafeInt(leftRedline) ||
              (leftRedline as number) + (v as number) <= (leftCombat as number)))),
      (v) =>
        isNonNegSafeInt(v) &&
        (!isNonNegSafeInt(rightCombat) ||
          ((v as number) <= (rightCombat as number) &&
            (!isNonNegSafeInt(rightRedline) ||
              (rightRedline as number) + (v as number) <= (rightCombat as number)))),
    );

    const leftHasTiers = Object.prototype.hasOwnProperty.call(left, 'throttleTierFrames');
    const rightHasTiers = Object.prototype.hasOwnProperty.call(right, 'throttleTierFrames');
    if (!leftHasTiers || !rightHasTiers) {
      safeAppendArray(mismatches, {
        field: `${path}.throttleTierFrames`,
        run1: leftHasTiers ? formatSafeValue(left['throttleTierFrames']) : '<missing>',
        run2: rightHasTiers ? formatSafeValue(right['throttleTierFrames']) : '<missing>',
      });
    } else {
      const tierDiffs = compareThrottleTierFrames(
        `${path}.throttleTierFrames`,
        left['throttleTierFrames'],
        right['throttleTierFrames'],
      );
      safeAppendAllMismatches(mismatches, tierDiffs);
      if (tierDiffs.length === 0) {
        const lt = left['throttleTierFrames'] as readonly [number, number, number, number];
        const rt = right['throttleTierFrames'] as readonly [number, number, number, number];
        const lSum = lt[0] + lt[1] + lt[2] + lt[3];
        const rSum = rt[0] + rt[1] + rt[2] + rt[3];
        const lBadSum =
          !Number.isSafeInteger(lSum) || (isNonNegSafeInt(leftCombat) && lSum > (leftCombat as number));
        const rBadSum =
          !Number.isSafeInteger(rSum) || (isNonNegSafeInt(rightCombat) && rSum > (rightCombat as number));
        if (lBadSum || rBadSum) {
          safeAppendArray(mismatches, {
            field: `${path}.throttleTierFrames`,
            run1: lBadSum ? `<sum-exceeds-combatFrames:${lSum}/${formatSafeValue(leftCombat)}>` : lt,
            run2: rBadSum ? `<sum-exceeds-combatFrames:${rSum}/${formatSafeValue(rightCombat)}>` : rt,
          });
        }
      }
    }
  }
  return mismatches;
}

function compareOwnValidatedField(
  mismatches: DeterminismMismatch[],
  path: string,
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  key: string,
  isValidLeft: (value: unknown) => boolean,
  isValidRight: (value: unknown) => boolean = isValidLeft,
): void {
  const leftHasOwn = Object.prototype.hasOwnProperty.call(left, key);
  const rightHasOwn = Object.prototype.hasOwnProperty.call(right, key);
  if (!leftHasOwn || !rightHasOwn) {
    safeAppendArray(mismatches, {
      field: `${path}.${key}`,
      run1: leftHasOwn
        ? isValidLeft(left[key])
          ? left[key]
          : `<invalid:${formatSafeValue(left[key])}>`
        : '<missing>',
      run2: rightHasOwn
        ? isValidRight(right[key])
          ? right[key]
          : `<invalid:${formatSafeValue(right[key])}>`
        : '<missing>',
    });
    return;
  }
  const lv = left[key];
  const rv = right[key];
  const lValid = isValidLeft(lv);
  const rValid = isValidRight(rv);
  if (!lValid || !rValid) {
    safeAppendArray(mismatches, {
      field: `${path}.${key}`,
      run1: lValid ? lv : `<invalid:${formatSafeValue(lv)}>`,
      run2: rValid ? rv : `<invalid:${formatSafeValue(rv)}>`,
    });
    return;
  }
  if (lv !== rv) {
    safeAppendArray(mismatches, {
      field: `${path}.${key}`,
      run1: lv,
      run2: rv,
    });
  }
}

function compareDeathContext(
  a: PlaytestDeathContext | null | undefined,
  b: PlaytestDeathContext | null | undefined,
): readonly DeterminismMismatch[] {
  if (a === null && b === null) {
    return [];
  }
  if (!isStrictPlainObject(a) || !isStrictPlainObject(b)) {
    return [
      {
        field: 'deathContext',
        run1: a === null ? null : isStrictPlainObject(a) ? a : `<non-object:${formatSafeValue(a)}>`,
        run2: b === null ? null : isStrictPlainObject(b) ? b : `<non-object:${formatSafeValue(b)}>`,
      },
    ];
  }
  const mismatches: DeterminismMismatch[] = [];
  const isNonNegSafeInt = (v: unknown): boolean =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  const isPositiveSafeInt = (v: unknown): boolean =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
  const isBool = (v: unknown): boolean => typeof v === 'boolean';
  const isFiniteNum = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
  const isNonNegFinite = (v: unknown): boolean =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const isThrottleTier = (v: unknown): boolean =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 3;
  const isTrimmedNonEmptyStr = (v: unknown): boolean =>
    typeof v === 'string' && v.trim().length > 0 && v === v.trim();
  const isUnitRatio = (v: unknown): boolean =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  const isPositiveUnitRatio = (v: unknown): boolean =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1;

  const aBossAlive = readOwnField(a, 'bossAlive');
  const bBossAlive = readOwnField(b, 'bossAlive');
  const bossNameValidatorFor =
    (bossAliveVal: unknown) =>
    (v: unknown): boolean =>
      bossAliveVal === false
        ? v === null
        : bossAliveVal === true
          ? isTrimmedNonEmptyStr(v)
          : v === null || isTrimmedNonEmptyStr(v);
  const bossHpRatioValidatorFor =
    (bossAliveVal: unknown) =>
    (v: unknown): boolean =>
      bossAliveVal === false
        ? v === null
        : bossAliveVal === true
          ? isPositiveUnitRatio(v)
          : v === null || isUnitRatio(v);

  compareOwnValidatedField(mismatches, 'deathContext', a, b, 'tick', isNonNegSafeInt);
  compareOwnValidatedField(mismatches, 'deathContext', a, b, 'tide', isPositiveSafeInt);
  compareOwnValidatedField(mismatches, 'deathContext', a, b, 'turretOverheated', isBool);
  compareOwnValidatedField(mismatches, 'deathContext', a, b, 'turretHeatRatio', isNonNegFinite);
  compareOwnValidatedField(mismatches, 'deathContext', a, b, 'throttleTier', isThrottleTier);
  compareOwnValidatedField(
    mismatches,
    'deathContext',
    a,
    b,
    'activeAsherCount',
    (v) => isNonNegSafeInt(v) && (aBossAlive === true ? (v as number) >= 1 : true),
    (v) => isNonNegSafeInt(v) && (bBossAlive === true ? (v as number) >= 1 : true),
  );
  compareOwnValidatedField(mismatches, 'deathContext', a, b, 'reserveCount', isNonNegSafeInt);
  compareOwnValidatedField(mismatches, 'deathContext', a, b, 'bossAlive', isBool);
  compareOwnValidatedField(
    mismatches,
    'deathContext',
    a,
    b,
    'bossDisplayName',
    bossNameValidatorFor(aBossAlive),
    bossNameValidatorFor(bBossAlive),
  );
  compareOwnValidatedField(
    mismatches,
    'deathContext',
    a,
    b,
    'bossFormIndex',
    (v) =>
      isNonNegSafeInt(v) &&
      (aBossAlive === false ? v === 0 : aBossAlive === true ? (v as number) >= 1 : true),
    (v) =>
      isNonNegSafeInt(v) &&
      (bBossAlive === false ? v === 0 : bBossAlive === true ? (v as number) >= 1 : true),
  );
  compareOwnValidatedField(
    mismatches,
    'deathContext',
    a,
    b,
    'bossHpRatio',
    bossHpRatioValidatorFor(aBossAlive),
    bossHpRatioValidatorFor(bBossAlive),
  );

  const aActiveAsherCount = readOwnField(a, 'activeAsherCount');
  const bActiveAsherCount = readOwnField(b, 'activeAsherCount');
  let aSumActiveByKind: number | null = null;
  let bSumActiveByKind: number | null = null;
  const aHasActiveByKind = Object.prototype.hasOwnProperty.call(a, 'activeByKind');
  const bHasActiveByKind = Object.prototype.hasOwnProperty.call(b, 'activeByKind');
  if (!aHasActiveByKind || !bHasActiveByKind) {
    safeAppendArray(mismatches, {
      field: 'deathContext.activeByKind',
      run1: aHasActiveByKind ? formatSafeValue(a['activeByKind']) : '<missing>',
      run2: bHasActiveByKind ? formatSafeValue(b['activeByKind']) : '<missing>',
    });
  } else {
    const aActiveRaw: unknown = a['activeByKind'];
    const bActiveRaw: unknown = b['activeByKind'];
    if (!isStrictPlainObject(aActiveRaw) || !isStrictPlainObject(bActiveRaw)) {
      safeAppendArray(mismatches, {
        field: 'deathContext.activeByKind',
        run1: isStrictPlainObject(aActiveRaw) ? aActiveRaw : `<non-object:${formatSafeValue(aActiveRaw)}>`,
        run2: isStrictPlainObject(bActiveRaw) ? bActiveRaw : `<non-object:${formatSafeValue(bActiveRaw)}>`,
      });
    } else {
      const allKeys = Array.from(
        new Set([...Object.keys(aActiveRaw), ...Object.keys(bActiveRaw)]),
      ).sort((x, y) => x.localeCompare(y));
      let sumA = 0;
      let sumB = 0;
      let allAValid = true;
      let allBValid = true;
      for (let i = 0; i < allKeys.length; i += 1) {
        const key = allKeys[i]!;
        const keyValid = isTrimmedNonEmptyStr(key);
        const aHasOwn = Object.prototype.hasOwnProperty.call(aActiveRaw, key);
        const bHasOwn = Object.prototype.hasOwnProperty.call(bActiveRaw, key);
        const aVal: unknown = aHasOwn ? aActiveRaw[key] : undefined;
        const bVal: unknown = bHasOwn ? bActiveRaw[key] : undefined;
        const aValid = aHasOwn && keyValid && isNonNegSafeInt(aVal);
        const bValid = bHasOwn && keyValid && isNonNegSafeInt(bVal);
        if (aHasOwn) {
          if (aValid) {
            sumA += aVal as number;
          } else {
            allAValid = false;
          }
        }
        if (bHasOwn) {
          if (bValid) {
            sumB += bVal as number;
          } else {
            allBValid = false;
          }
        }
        if (!aHasOwn || !bHasOwn) {
          safeAppendArray(mismatches, {
            field: `deathContext.activeByKind.${key}`,
            run1: aHasOwn
              ? aValid
                ? aVal
                : keyValid
                  ? `<invalid:${formatSafeValue(aVal)}>`
                  : `<invalid-key:${formatSafeValue(key)}>`
              : null,
            run2: bHasOwn
              ? bValid
                ? bVal
                : keyValid
                  ? `<invalid:${formatSafeValue(bVal)}>`
                  : `<invalid-key:${formatSafeValue(key)}>`
              : null,
          });
          continue;
        }
        if (!aValid || !bValid) {
          safeAppendArray(mismatches, {
            field: `deathContext.activeByKind.${key}`,
            run1: aValid
              ? aVal
              : keyValid
                ? `<invalid:${formatSafeValue(aVal)}>`
                : `<invalid-key:${formatSafeValue(key)}>`,
            run2: bValid
              ? bVal
              : keyValid
                ? `<invalid:${formatSafeValue(bVal)}>`
                : `<invalid-key:${formatSafeValue(key)}>`,
          });
          continue;
        }
        if (aVal !== bVal) {
          safeAppendArray(mismatches, {
            field: `deathContext.activeByKind.${key}`,
            run1: aVal,
            run2: bVal,
          });
        }
      }
      if (allAValid && Number.isSafeInteger(sumA)) {
        aSumActiveByKind = sumA;
      }
      if (allBValid && Number.isSafeInteger(sumB)) {
        bSumActiveByKind = sumB;
      }
      const aSumBad =
        allAValid &&
        (!Number.isSafeInteger(sumA) ||
          (isNonNegSafeInt(aActiveAsherCount) && sumA > (aActiveAsherCount as number)));
      const bSumBad =
        allBValid &&
        (!Number.isSafeInteger(sumB) ||
          (isNonNegSafeInt(bActiveAsherCount) && sumB > (bActiveAsherCount as number)));
      const aBossEmptyActiveByKind = allAValid && aBossAlive === true && sumA < 1;
      const bBossEmptyActiveByKind = allBValid && bBossAlive === true && sumB < 1;
      if (aSumBad || bSumBad || aBossEmptyActiveByKind || bBossEmptyActiveByKind) {
        safeAppendArray(mismatches, {
          field: 'deathContext.activeByKind',
          run1: aSumBad
            ? `<sum-exceeds-activeAsherCount:${sumA}/${formatSafeValue(aActiveAsherCount)}>`
            : aBossEmptyActiveByKind
              ? `<bossAlive-requires-activeByKind-sum>=1:${sumA}>`
              : aActiveRaw,
          run2: bSumBad
            ? `<sum-exceeds-activeAsherCount:${sumB}/${formatSafeValue(bActiveAsherCount)}>`
            : bBossEmptyActiveByKind
              ? `<bossAlive-requires-activeByKind-sum>=1:${sumB}>`
              : bActiveRaw,
        });
      }
    }
  }

  const aHasTop5 = Object.prototype.hasOwnProperty.call(a, 'nearDefenseLineTop5');
  const bHasTop5 = Object.prototype.hasOwnProperty.call(b, 'nearDefenseLineTop5');
  if (!aHasTop5 || !bHasTop5) {
    safeAppendArray(mismatches, {
      field: 'deathContext.nearDefenseLineTop5',
      run1: aHasTop5 ? formatSafeValue(a['nearDefenseLineTop5']) : '<missing>',
      run2: bHasTop5 ? formatSafeValue(b['nearDefenseLineTop5']) : '<missing>',
    });
    return mismatches;
  }
  const aTop5: unknown = a['nearDefenseLineTop5'];
  const bTop5: unknown = b['nearDefenseLineTop5'];
  if (!isSafePlainArray(aTop5) || !isSafePlainArray(bTop5)) {
    safeAppendArray(mismatches, {
      field: 'deathContext.nearDefenseLineTop5',
      run1: isSafePlainArray(aTop5) ? aTop5 : `<non-array:${formatSafeValue(aTop5)}>`,
      run2: isSafePlainArray(bTop5) ? bTop5 : `<non-array:${formatSafeValue(bTop5)}>`,
    });
    return mismatches;
  }

  if (aTop5.length !== bTop5.length) {
    safeAppendArray(mismatches, {
      field: 'deathContext.nearDefenseLineTop5.length',
      run1: aTop5.length,
      run2: bTop5.length,
    });
  } else if (aTop5.length > 5) {
    safeAppendArray(mismatches, {
      field: 'deathContext.nearDefenseLineTop5.length',
      run1: `<exceeds-5:${aTop5.length}>`,
      run2: `<exceeds-5:${bTop5.length}>`,
    });
  } else {
    const itemChecks: readonly [keyof NearDefenseLineAsher, (value: unknown) => boolean][] = [
      ['kind', isTrimmedNonEmptyStr],
      ['simX', isFiniteNum],
      ['simY', isFiniteNum],
      ['hp', isNonNegFinite],
      ['shield', isNonNegFinite],
    ];
    let aLiveTop5 = 0;
    let bLiveTop5 = 0;
    const aTop5ByKind = new Map<string, number>();
    const bTop5ByKind = new Map<string, number>();
    for (let i = 0; i < aTop5.length; i += 1) {
      const aHasOwn = Object.prototype.hasOwnProperty.call(aTop5, i);
      const bHasOwn = Object.prototype.hasOwnProperty.call(bTop5, i);
      if (!aHasOwn || !bHasOwn) {
        safeAppendArray(mismatches, {
          field: `deathContext.nearDefenseLineTop5[${i}]`,
          run1: aHasOwn ? formatSafeValue(aTop5[i]) : '<sparse-hole>',
          run2: bHasOwn ? formatSafeValue(bTop5[i]) : '<sparse-hole>',
        });
        continue;
      }
      const left: unknown = aTop5[i];
      const right: unknown = bTop5[i];
      if (!isStrictPlainObject(left) || !isStrictPlainObject(right)) {
        safeAppendArray(mismatches, {
          field: `deathContext.nearDefenseLineTop5[${i}]`,
          run1: isStrictPlainObject(left) ? left : `<non-object:${formatSafeValue(left)}>`,
          run2: isStrictPlainObject(right) ? right : `<non-object:${formatSafeValue(right)}>`,
        });
        continue;
      }
      const lKind = readOwnField(left, 'kind');
      const rKind = readOwnField(right, 'kind');
      if (isTrimmedNonEmptyStr(lKind)) {
        aTop5ByKind.set(lKind as string, (aTop5ByKind.get(lKind as string) ?? 0) + 1);
      }
      if (isTrimmedNonEmptyStr(rKind)) {
        bTop5ByKind.set(rKind as string, (bTop5ByKind.get(rKind as string) ?? 0) + 1);
      }
      const lHp = readOwnField(left, 'hp');
      const rHp = readOwnField(right, 'hp');
      if (isNonNegFinite(lHp) && (lHp as number) > 0) {
        aLiveTop5 += 1;
      }
      if (isNonNegFinite(rHp) && (rHp as number) > 0) {
        bLiveTop5 += 1;
      }
      for (let f = 0; f < itemChecks.length; f += 1) {
        const [fieldKey, validator] = itemChecks[f]!;
        compareOwnValidatedField(
          mismatches,
          `deathContext.nearDefenseLineTop5[${i}]`,
          left,
          right,
          fieldKey,
          validator,
        );
      }
    }
    const aActiveMap = aHasActiveByKind && isStrictPlainObject(a['activeByKind']) ? a['activeByKind'] : null;
    const bActiveMap = bHasActiveByKind && isStrictPlainObject(b['activeByKind']) ? b['activeByKind'] : null;
    const hasGhostTop5Kind = (
      top5Map: ReadonlyMap<string, number>,
      activeMap: Record<string, unknown> | null,
    ): string | null => {
      if (activeMap === null) {
        return null;
      }
      for (const [kind, count] of top5Map.entries()) {
        const hasOwn = Object.prototype.hasOwnProperty.call(activeMap, kind);
        const activeVal: unknown = hasOwn ? activeMap[kind] : undefined;
        if (!hasOwn || !isNonNegSafeInt(activeVal) || count > (activeVal as number)) {
          return `${kind}:${count}/${hasOwn ? formatSafeValue(activeVal) : '<missing>'}`;
        }
      }
      return null;
    };
    const aGhostKind = hasGhostTop5Kind(aTop5ByKind, aActiveMap);
    const bGhostKind = hasGhostTop5Kind(bTop5ByKind, bActiveMap);
    const aTop5OverCount =
      (isNonNegSafeInt(aActiveAsherCount) && aLiveTop5 > (aActiveAsherCount as number)) ||
      (aSumActiveByKind !== null && aLiveTop5 > aSumActiveByKind) ||
      aGhostKind !== null;
    const bTop5OverCount =
      (isNonNegSafeInt(bActiveAsherCount) && bLiveTop5 > (bActiveAsherCount as number)) ||
      (bSumActiveByKind !== null && bLiveTop5 > bSumActiveByKind) ||
      bGhostKind !== null;
    if (aTop5OverCount || bTop5OverCount) {
      safeAppendArray(mismatches, {
        field: 'deathContext.nearDefenseLineTop5',
        run1: aTop5OverCount
          ? aGhostKind !== null
            ? `<ghost-or-overcount-kind:${aGhostKind}>`
            : `<live-entries-exceed-active:${aLiveTop5}/${formatSafeValue(aActiveAsherCount)}>`
          : aTop5,
        run2: bTop5OverCount
          ? bGhostKind !== null
            ? `<ghost-or-overcount-kind:${bGhostKind}>`
            : `<live-entries-exceed-active:${bLiveTop5}/${formatSafeValue(bActiveAsherCount)}>`
          : bTop5,
      });
    }
  }
  return mismatches;
}

function compareStringList(
  field: string,
  a: readonly string[] | null | undefined,
  b: readonly string[] | null | undefined,
): readonly DeterminismMismatch[] {
  const aIsArr = isSafePlainArray(a);
  const bIsArr = isSafePlainArray(b);
  if (!aIsArr || !bIsArr) {
    return [
      {
        field,
        run1: aIsArr ? a : `<non-array:${formatSafeValue(a)}>`,
        run2: bIsArr ? b : `<non-array:${formatSafeValue(b)}>`,
      },
    ];
  }
  if (a.length !== b.length) {
    return [{ field, run1: a, run2: b }];
  }
  for (let i = 0; i < a.length; i += 1) {
    const aHasOwn = Object.prototype.hasOwnProperty.call(a, i);
    const bHasOwn = Object.prototype.hasOwnProperty.call(b, i);
    if (!aHasOwn || !bHasOwn) {
      return [
        {
          field: `${field}[${i}]`,
          run1: aHasOwn ? formatSafeValue(a[i]) : '<sparse-hole>',
          run2: bHasOwn ? formatSafeValue(b[i]) : '<sparse-hole>',
        },
      ];
    }
    const aVal: unknown = a[i];
    const bVal: unknown = b[i];
    const aValid = typeof aVal === 'string' && aVal.trim().length > 0 && aVal === aVal.trim();
    const bValid = typeof bVal === 'string' && bVal.trim().length > 0 && bVal === bVal.trim();
    if (!aValid || !bValid) {
      return [
        {
          field: `${field}[${i}]`,
          run1: aValid ? aVal : `<invalid:${formatSafeValue(aVal)}>`,
          run2: bValid ? bVal : `<invalid:${formatSafeValue(bVal)}>`,
        },
      ];
    }
    if (aVal !== bVal) {
      return [{ field, run1: a, run2: b }];
    }
  }
  return [];
}

export interface CompareDeterminismOptions {
  readonly allowDirty?: boolean;
  readonly allowUnrecognizedEntities?: boolean;
}

/**
 * Verifies strict equality of all deterministic gameplay metrics across two isolated runs.
 */
export function compareDeterminism(
  run1: PlaytestRunReport,
  run2: PlaytestRunReport,
  options?: CompareDeterminismOptions,
): readonly DeterminismMismatch[] {
  const allowDirty = readOwnField(options, 'allowDirty') === true;
  const allowUnrecognizedEntities = readOwnField(options, 'allowUnrecognizedEntities') === true;
  const invalidRun1 = describeInvalidReportSections(run1, 'run1', ['gameplay', 'environment']);
  const invalidRun2 = describeInvalidReportSections(run2, 'run2', ['gameplay', 'environment']);
  if (invalidRun1 !== null || invalidRun2 !== null) {
    const invalidMismatches: DeterminismMismatch[] = [];
    if (invalidRun1 !== null) {
      safeAppendArray(invalidMismatches, { field: 'run1', run1: invalidRun1, run2: null });
    }
    if (invalidRun2 !== null) {
      safeAppendArray(invalidMismatches, { field: 'run2', run1: null, run2: invalidRun2 });
    }
    return invalidMismatches;
  }
  const g1 = run1.gameplay;
  const g2 = run2.gameplay;
  const mismatches: DeterminismMismatch[] = [];
  const hasMismatch = (pred: (m: DeterminismMismatch) => boolean): boolean => {
    for (let i = 0; i < mismatches.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(mismatches, i)) {
        continue;
      }
      const entry = mismatches[i];
      if (entry !== undefined && entry !== null && pred(entry)) {
        return true;
      }
    }
    return false;
  };

  const r1Obj = run1 as unknown as Record<string, unknown>;
  const r2Obj = run2 as unknown as Record<string, unknown>;
  const e1Obj = run1.environment as unknown as Record<string, unknown>;
  const e2Obj = run2.environment as unknown as Record<string, unknown>;
  const g1Obj = g1 as unknown as Record<string, unknown>;
  const g2Obj = g2 as unknown as Record<string, unknown>;

  const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const isPosFinite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const isPositiveInt = (v: unknown): v is number => isValidNonNegativeInt(v) && v >= 1;
  const isUnitRatio = (v: unknown): boolean =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  const isNonEmptyTrimmedString = (v: unknown): boolean =>
    typeof v === 'string' && v.trim().length > 0 && v === v.trim();
  const isNullableNonEmptyTrimmedString = (v: unknown): boolean =>
    v === null || isNonEmptyTrimmedString(v);
  const isNullableFiniteNumber = (v: unknown): boolean => v === null || isFiniteNumber(v);
  const isNonNegNumber = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const isNullableNonNegInt = (v: unknown): boolean => v === null || isValidNonNegativeInt(v);
  const isNullableJumpStartTide = (v: unknown): boolean =>
    v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 2 && v <= 20);
  const isValidPolicy = (v: unknown): boolean => v === 'tactical' || v === 'dumb';
  const isValidRendererType = (v: unknown): boolean =>
    v === 'webgl2' || v === 'webgl' || v === 'canvas2d';
  const isBoolean = (v: unknown): boolean => typeof v === 'boolean';

  const scalarChecks: ReadonlyArray<{
    readonly field: string;
    readonly left: Record<string, unknown>;
    readonly right: Record<string, unknown>;
    readonly key: string;
    readonly isValid: (value: unknown) => boolean;
    readonly optionalNullable?: boolean;
  }> = [
    {
      field: 'schemaVersion',
      left: r1Obj,
      right: r2Obj,
      key: 'schemaVersion',
      isValid: (v) => v === 1,
    },
    {
      field: 'mode',
      left: r1Obj,
      right: r2Obj,
      key: 'mode',
      isValid: (v) => v === 'normal' || v === 'stress',
    },
    {
      field: 'report.policy',
      left: r1Obj,
      right: r2Obj,
      key: 'policy',
      isValid: isValidPolicy,
    },
    { field: 'noHitstop', left: r1Obj, right: r2Obj, key: 'noHitstop', isValid: isBoolean },
    {
      field: 'unlockAllCards',
      left: e1Obj,
      right: e2Obj,
      key: 'unlockAllCards',
      isValid: isBoolean,
    },
    // [R79-7b] Provenance & run-config environment parity checks
    {
      field: 'environment.gameTreeHash',
      left: e1Obj,
      right: e2Obj,
      key: 'gameTreeHash',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'environment.gameDirty',
      left: e1Obj,
      right: e2Obj,
      key: 'gameDirty',
      isValid: allowDirty ? isBoolean : (v) => v === false,
    },
    {
      field: 'environment.qaHarnessTreeHash',
      left: e1Obj,
      right: e2Obj,
      key: 'qaHarnessTreeHash',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'environment.qaHarnessDirty',
      left: e1Obj,
      right: e2Obj,
      key: 'qaHarnessDirty',
      isValid: allowDirty ? isBoolean : (v) => v === false,
    },
    {
      field: 'environment.phaserMode',
      left: e1Obj,
      right: e2Obj,
      key: 'phaserMode',
      isValid: isValidPhaserBuildMode,
    },
    {
      field: 'environment.startTide',
      left: e1Obj,
      right: e2Obj,
      key: 'startTide',
      isValid: isNullableJumpStartTide,
    },
    {
      field: 'environment.screenshotsEnabled',
      left: e1Obj,
      right: e2Obj,
      key: 'screenshotsEnabled',
      isValid: isBoolean,
    },
    {
      field: 'environment.pace',
      left: e1Obj,
      right: e2Obj,
      key: 'pace',
      isValid: isValidChromeFramePace,
    },
    {
      field: 'environment.policy',
      left: e1Obj,
      right: e2Obj,
      key: 'policy',
      isValid: isValidPolicy,
    },
    {
      field: 'environment.policyVersion',
      left: e1Obj,
      right: e2Obj,
      key: 'policyVersion',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'environment.chromeVersion',
      left: e1Obj,
      right: e2Obj,
      key: 'chromeVersion',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'environment.rendererType',
      left: e1Obj,
      right: e2Obj,
      key: 'rendererType',
      isValid: isValidRendererType,
    },
    {
      field: 'environment.webglVendor',
      left: e1Obj,
      right: e2Obj,
      key: 'webglVendor',
      isValid: isNullableNonEmptyTrimmedString,
    },
    {
      field: 'environment.webglRenderer',
      left: e1Obj,
      right: e2Obj,
      key: 'webglRenderer',
      isValid: isNullableNonEmptyTrimmedString,
    },
    {
      field: 'environment.crossOriginIsolated',
      left: e1Obj,
      right: e2Obj,
      key: 'crossOriginIsolated',
      isValid: isBoolean,
    },
    {
      field: 'environment.nodeVersion',
      left: e1Obj,
      right: e2Obj,
      key: 'nodeVersion',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'environment.platform',
      left: e1Obj,
      right: e2Obj,
      key: 'platform',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'outcome',
      left: g1Obj,
      right: g2Obj,
      key: 'outcome',
      isValid: (v) =>
        v === 'victory' || v === 'defeat' || v === 'timeout' || v === 'stress_complete',
    },
    {
      field: 'turretId',
      left: g1Obj,
      right: g2Obj,
      key: 'turretId',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'simTurretId',
      left: g1Obj,
      right: g2Obj,
      key: 'simTurretId',
      isValid: isNonEmptyTrimmedString,
    },
    {
      field: 'stressTargetCount',
      left: g1Obj,
      right: g2Obj,
      key: 'stressTargetCount',
      isValid: isNullableNonNegInt,
      optionalNullable: true,
    },
    {
      field: 'policy',
      left: g1Obj,
      right: g2Obj,
      key: 'policy',
      isValid: (v) => v === 'tactical' || v === 'dumb',
    },
    {
      field: 'requestedSeed',
      left: g1Obj,
      right: g2Obj,
      key: 'requestedSeed',
      isValid: isUint32Seed,
    },
    { field: 'seed', left: g1Obj, right: g2Obj, key: 'seed', isValid: isUint32Seed },
    {
      field: 'requestedStartTide',
      left: g1Obj,
      right: g2Obj,
      key: 'requestedStartTide',
      isValid: isNullableJumpStartTide,
    },
    {
      field: 'startTide',
      left: g1Obj,
      right: g2Obj,
      key: 'startTide',
      isValid: isNullableJumpStartTide,
    },
    {
      field: 'ticksPerFrame',
      left: r1Obj,
      right: r2Obj,
      key: 'ticksPerFrame',
      isValid: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3,
    },
    { field: 'finalTide', left: g1Obj, right: g2Obj, key: 'finalTide', isValid: isPositiveInt },
    {
      field: 'finalTick',
      left: g1Obj,
      right: g2Obj,
      key: 'finalTick',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'renderedFrames',
      left: g1Obj,
      right: g2Obj,
      key: 'renderedFrames',
      isValid: isValidSafeNonNegativeInt,
    },
    {
      field: 'warmupFrames',
      left: g1Obj,
      right: g2Obj,
      key: 'warmupFrames',
      isValid: isValidSafeNonNegativeInt,
    },
    {
      field: 'measuredFrames',
      left: g1Obj,
      right: g2Obj,
      key: 'measuredFrames',
      isValid: isValidSafeNonNegativeInt,
    },
    { field: 'kills', left: g1Obj, right: g2Obj, key: 'kills', isValid: isValidNonNegativeInt },
    {
      field: 'finalHp',
      left: g1Obj,
      right: g2Obj,
      key: 'finalHp',
      isValid: isNonNegNumber,
    },
    { field: 'maxHp', left: g1Obj, right: g2Obj, key: 'maxHp', isValid: isPosFinite },
    {
      field: 'lastRunAshEarned',
      left: g1Obj,
      right: g2Obj,
      key: 'lastRunAshEarned',
      isValid: isNullableFiniteNumber,
    },
    {
      field: 'overheatCount',
      left: g1Obj,
      right: g2Obj,
      key: 'overheatCount',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'throttleDownCount',
      left: g1Obj,
      right: g2Obj,
      key: 'throttleDownCount',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'throttleUpCount',
      left: g1Obj,
      right: g2Obj,
      key: 'throttleUpCount',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'observedThrottleChanges',
      left: g1Obj,
      right: g2Obj,
      key: 'observedThrottleChanges',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'combatFrames',
      left: g1Obj,
      right: g2Obj,
      key: 'combatFrames',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'redlineFrames',
      left: g1Obj,
      right: g2Obj,
      key: 'redlineFrames',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'redlineFrameRatio',
      left: g1Obj,
      right: g2Obj,
      key: 'redlineFrameRatio',
      isValid: isUnitRatio,
    },
    {
      field: 'overheatedFrames',
      left: g1Obj,
      right: g2Obj,
      key: 'overheatedFrames',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'overheatedFrameRatio',
      left: g1Obj,
      right: g2Obj,
      key: 'overheatedFrameRatio',
      isValid: isUnitRatio,
    },
    {
      field: 'upgradesPickedCount',
      left: g1Obj,
      right: g2Obj,
      key: 'upgradesPickedCount',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'bossEncountered',
      left: g1Obj,
      right: g2Obj,
      key: 'bossEncountered',
      isValid: isBoolean,
    },
    {
      field: 'bossDisplayName',
      left: g1Obj,
      right: g2Obj,
      key: 'bossDisplayName',
      isValid: isNullableNonEmptyTrimmedString,
    },
    {
      field: 'damageOverlapsPeak',
      left: g1Obj,
      right: g2Obj,
      key: 'damageOverlapsPeak',
      isValid: isValidNonNegativeInt,
    },
    {
      field: 'consoleErrorCount',
      left: g1Obj,
      right: g2Obj,
      key: 'consoleErrorCount',
      isValid: (v) => v === 0,
    },
    {
      field: 'metaLoadStatus',
      left: g1Obj,
      right: g2Obj,
      key: 'metaLoadStatus',
      isValid: (v) => v === 'ok',
    },
    {
      field: 'selectedTurretConfirmed',
      left: g1Obj,
      right: g2Obj,
      key: 'selectedTurretConfirmed',
      isValid: (v) => v === null || isNonEmptyTrimmedString(v),
    },
    {
      field: 'unlockedCardCount',
      left: g1Obj,
      right: g2Obj,
      key: 'unlockedCardCount',
      isValid: isNullableNonNegInt,
    },
  ];

  for (let i = 0; i < scalarChecks.length; i += 1) {
    const check = scalarChecks[i]!;
    const leftHasOwn = hasOwnField(check.left, check.key);
    const rightHasOwn = hasOwnField(check.right, check.key);
    if (!check.optionalNullable && (!leftHasOwn || !rightHasOwn)) {
      safeAppendArray(mismatches, {
        field: check.field,
        run1: leftHasOwn ? readOwnField(check.left, check.key) : '<missing>',
        run2: rightHasOwn ? readOwnField(check.right, check.key) : '<missing>',
      });
      continue;
    }
    const raw1 = leftHasOwn ? readOwnField(check.left, check.key) : undefined;
    const raw2 = rightHasOwn ? readOwnField(check.right, check.key) : undefined;
    const v1 = check.optionalNullable && raw1 === undefined ? null : raw1;
    const v2 = check.optionalNullable && raw2 === undefined ? null : raw2;
    const v1Valid = check.isValid(v1);
    const v2Valid = check.isValid(v2);
    if (!v1Valid || !v2Valid) {
      safeAppendArray(mismatches, {
        field: check.field,
        run1: v1Valid ? v1 : `<invalid:${formatSafeValue(v1)}>`,
        run2: v2Valid ? v2 : `<invalid:${formatSafeValue(v2)}>`,
      });
      continue;
    }
    if (v1 !== v2) {
      safeAppendArray(mismatches, {
        field: check.field,
        run1: v1,
        run2: v2,
      });
    }
  }

  // [R79-7b] 3-way policy sync, WebGL non-null webglRenderer, and normalized environment.chromeFlags parity
  const r1PolicyOwn = readOwnField(r1Obj, 'policy');
  const g1PolicyOwn = readOwnField(g1Obj, 'policy');
  const e1PolicyOwn = readOwnField(e1Obj, 'policy');
  const r2PolicyOwn = readOwnField(r2Obj, 'policy');
  const g2PolicyOwn = readOwnField(g2Obj, 'policy');
  const e2PolicyOwn = readOwnField(e2Obj, 'policy');
  const run1PolicyDesync =
    isValidPolicy(r1PolicyOwn) &&
    isValidPolicy(g1PolicyOwn) &&
    isValidPolicy(e1PolicyOwn) &&
    (r1PolicyOwn !== g1PolicyOwn || e1PolicyOwn !== g1PolicyOwn);
  const run2PolicyDesync =
    isValidPolicy(r2PolicyOwn) &&
    isValidPolicy(g2PolicyOwn) &&
    isValidPolicy(e2PolicyOwn) &&
    (r2PolicyOwn !== g2PolicyOwn || e2PolicyOwn !== g2PolicyOwn);
  if (run1PolicyDesync || run2PolicyDesync) {
    safeAppendArray(mismatches, {
      field: 'policySync',
      run1: `${formatSafeValue(r1PolicyOwn)}/${formatSafeValue(g1PolicyOwn)}/${formatSafeValue(e1PolicyOwn)}`,
      run2: `${formatSafeValue(r2PolicyOwn)}/${formatSafeValue(g2PolicyOwn)}/${formatSafeValue(e2PolicyOwn)}`,
    });
  }

  // [R79-7b R2 / R81-4] 3-way startTide sync, stress-mode startTide ban, and jump-start unlockAllCards=true invariant
  const r1ModeOwn = readOwnField(r1Obj, 'mode');
  const r2ModeOwn = readOwnField(r2Obj, 'mode');
  const e1StartTideOwn = readOwnField(e1Obj, 'startTide');
  const g1ReqStartTideOwn = readOwnField(g1Obj, 'requestedStartTide');
  const g1StartTideOwn = readOwnField(g1Obj, 'startTide');
  const e2StartTideOwn = readOwnField(e2Obj, 'startTide');
  const g2ReqStartTideOwn = readOwnField(g2Obj, 'requestedStartTide');
  const g2StartTideOwn = readOwnField(g2Obj, 'startTide');
  const run1StartTideDesync =
    isNullableJumpStartTide(e1StartTideOwn) &&
    isNullableJumpStartTide(g1ReqStartTideOwn) &&
    isNullableJumpStartTide(g1StartTideOwn) &&
    (e1StartTideOwn !== g1ReqStartTideOwn || g1StartTideOwn !== g1ReqStartTideOwn);
  const run2StartTideDesync =
    isNullableJumpStartTide(e2StartTideOwn) &&
    isNullableJumpStartTide(g2ReqStartTideOwn) &&
    isNullableJumpStartTide(g2StartTideOwn) &&
    (e2StartTideOwn !== g2ReqStartTideOwn || g2StartTideOwn !== g2ReqStartTideOwn);
  const run1HasNonNullStartTide =
    (e1StartTideOwn !== null && e1StartTideOwn !== undefined) ||
    (g1ReqStartTideOwn !== null && g1ReqStartTideOwn !== undefined) ||
    (g1StartTideOwn !== null && g1StartTideOwn !== undefined);
  const run2HasNonNullStartTide =
    (e2StartTideOwn !== null && e2StartTideOwn !== undefined) ||
    (g2ReqStartTideOwn !== null && g2ReqStartTideOwn !== undefined) ||
    (g2StartTideOwn !== null && g2StartTideOwn !== undefined);
  const run1StressStartTide = r1ModeOwn === 'stress' && run1HasNonNullStartTide;
  const run2StressStartTide = r2ModeOwn === 'stress' && run2HasNonNullStartTide;
  if (
    run1StartTideDesync ||
    run2StartTideDesync ||
    run1StressStartTide ||
    run2StressStartTide
  ) {
    safeAppendArray(mismatches, {
      field: 'startTideSync',
      run1: `${formatSafeValue(r1ModeOwn)}:${formatSafeValue(e1StartTideOwn)}/${formatSafeValue(g1ReqStartTideOwn)}/${formatSafeValue(g1StartTideOwn)}`,
      run2: `${formatSafeValue(r2ModeOwn)}:${formatSafeValue(e2StartTideOwn)}/${formatSafeValue(g2ReqStartTideOwn)}/${formatSafeValue(g2StartTideOwn)}`,
    });
  }
  const e1UnlockAllCardsOwn = readOwnField(e1Obj, 'unlockAllCards');
  const e2UnlockAllCardsOwn = readOwnField(e2Obj, 'unlockAllCards');
  const run1JumpMissingUnlock = run1HasNonNullStartTide && e1UnlockAllCardsOwn !== true;
  const run2JumpMissingUnlock = run2HasNonNullStartTide && e2UnlockAllCardsOwn !== true;
  if (
    (run1JumpMissingUnlock || run2JumpMissingUnlock) &&
    !hasMismatch((m) => m.field === 'unlockAllCards')
  ) {
    safeAppendArray(mismatches, {
      field: 'unlockAllCards',
      run1: run1JumpMissingUnlock
        ? `<requires-true-for-startTide:${formatSafeValue(e1UnlockAllCardsOwn)}>`
        : e1UnlockAllCardsOwn,
      run2: run2JumpMissingUnlock
        ? `<requires-true-for-startTide:${formatSafeValue(e2UnlockAllCardsOwn)}>`
        : e2UnlockAllCardsOwn,
    });
  }

  // [R83-2] Paired-invalidity rejections for consoleErrors, seed===requestedSeed, mode/noHitstop/outcome,
  // selectedTurretConfirmed/simTurretId/stressTargetCount, and finalTide >= effectiveStartTide
  const leftHasConsoleErrors = hasOwnField(r1Obj, 'consoleErrors');
  const rightHasConsoleErrors = hasOwnField(r2Obj, 'consoleErrors');
  const rawConsoleErrors1 = leftHasConsoleErrors ? readOwnField(r1Obj, 'consoleErrors') : undefined;
  const rawConsoleErrors2 = rightHasConsoleErrors ? readOwnField(r2Obj, 'consoleErrors') : undefined;
  const ce1Valid = leftHasConsoleErrors && isSafePlainArray(rawConsoleErrors1) && rawConsoleErrors1.length === 0;
  const ce2Valid = rightHasConsoleErrors && isSafePlainArray(rawConsoleErrors2) && rawConsoleErrors2.length === 0;
  if (!ce1Valid || !ce2Valid) {
    safeAppendArray(mismatches, {
      field: 'consoleErrors',
      run1: ce1Valid
        ? []
        : !leftHasConsoleErrors
          ? '<missing>'
          : isSafePlainArray(rawConsoleErrors1)
            ? `<non-empty:${rawConsoleErrors1.length}>`
            : `<invalid:${formatSafeValue(rawConsoleErrors1)}>`,
      run2: ce2Valid
        ? []
        : !rightHasConsoleErrors
          ? '<missing>'
          : isSafePlainArray(rawConsoleErrors2)
            ? `<non-empty:${rawConsoleErrors2.length}>`
            : `<invalid:${formatSafeValue(rawConsoleErrors2)}>`,
    });
  }

  const g1ReqSeedOwn = readOwnField(g1Obj, 'requestedSeed');
  const g1SeedOwn = readOwnField(g1Obj, 'seed');
  const g2ReqSeedOwn = readOwnField(g2Obj, 'requestedSeed');
  const g2SeedOwn = readOwnField(g2Obj, 'seed');
  const r1SeedMismatch =
    isUint32Seed(g1ReqSeedOwn) && isUint32Seed(g1SeedOwn) && g1SeedOwn !== g1ReqSeedOwn;
  const r2SeedMismatch =
    isUint32Seed(g2ReqSeedOwn) && isUint32Seed(g2SeedOwn) && g2SeedOwn !== g2ReqSeedOwn;
  if ((r1SeedMismatch || r2SeedMismatch) && !hasMismatch((m) => m.field === 'seed')) {
    safeAppendArray(mismatches, {
      field: 'seed',
      run1: r1SeedMismatch
        ? `<mismatches-requestedSeed:${formatSafeValue(g1SeedOwn)}!=${formatSafeValue(g1ReqSeedOwn)}>`
        : g1SeedOwn,
      run2: r2SeedMismatch
        ? `<mismatches-requestedSeed:${formatSafeValue(g2SeedOwn)}!=${formatSafeValue(g2ReqSeedOwn)}>`
        : g2SeedOwn,
    });
  }

  const r1NoHitstopOwn = readOwnField(r1Obj, 'noHitstop');
  const r2NoHitstopOwn = readOwnField(r2Obj, 'noHitstop');
  const r1NormalNoHitstop = r1ModeOwn === 'normal' && r1NoHitstopOwn === true;
  const r2NormalNoHitstop = r2ModeOwn === 'normal' && r2NoHitstopOwn === true;
  if ((r1NormalNoHitstop || r2NormalNoHitstop) && !hasMismatch((m) => m.field === 'noHitstop')) {
    safeAppendArray(mismatches, {
      field: 'noHitstop',
      run1: r1NormalNoHitstop ? '<disallowed-for-normal:true>' : r1NoHitstopOwn,
      run2: r2NormalNoHitstop ? '<disallowed-for-normal:true>' : r2NoHitstopOwn,
    });
  }

  const g1OutcomeOwn = readOwnField(g1Obj, 'outcome');
  const g2OutcomeOwn = readOwnField(g2Obj, 'outcome');
  const r1BadModeOutcome =
    (r1ModeOwn === 'stress' && g1OutcomeOwn !== 'stress_complete') ||
    (r1ModeOwn === 'normal' && g1OutcomeOwn === 'stress_complete');
  const r2BadModeOutcome =
    (r2ModeOwn === 'stress' && g2OutcomeOwn !== 'stress_complete') ||
    (r2ModeOwn === 'normal' && g2OutcomeOwn === 'stress_complete');
  if ((r1BadModeOutcome || r2BadModeOutcome) && !hasMismatch((m) => m.field === 'outcome')) {
    safeAppendArray(mismatches, {
      field: 'outcome',
      run1: r1BadModeOutcome
        ? `<invalid-for-${String(r1ModeOwn)}:${formatSafeValue(g1OutcomeOwn)}>`
        : g1OutcomeOwn,
      run2: r2BadModeOutcome
        ? `<invalid-for-${String(r2ModeOwn)}:${formatSafeValue(g2OutcomeOwn)}>`
        : g2OutcomeOwn,
    });
  }

  const g1TurretIdOwn = readOwnField(g1Obj, 'turretId');
  const g2TurretIdOwn = readOwnField(g2Obj, 'turretId');
  const g1SimTurretOwn = readOwnField(g1Obj, 'simTurretId');
  const g2SimTurretOwn = readOwnField(g2Obj, 'simTurretId');
  const r1ExpectedSimTurret =
    r1ModeOwn === 'stress'
      ? 'autocannon'
      : r1ModeOwn === 'normal' && isNonEmptyTrimmedString(g1TurretIdOwn)
        ? g1TurretIdOwn
        : null;
  const r2ExpectedSimTurret =
    r2ModeOwn === 'stress'
      ? 'autocannon'
      : r2ModeOwn === 'normal' && isNonEmptyTrimmedString(g2TurretIdOwn)
        ? g2TurretIdOwn
        : null;
  const r1BadSimTurret =
    r1ExpectedSimTurret !== null && g1SimTurretOwn !== r1ExpectedSimTurret;
  const r2BadSimTurret =
    r2ExpectedSimTurret !== null && g2SimTurretOwn !== r2ExpectedSimTurret;
  if ((r1BadSimTurret || r2BadSimTurret) && !hasMismatch((m) => m.field === 'simTurretId')) {
    safeAppendArray(mismatches, {
      field: 'simTurretId',
      run1: r1BadSimTurret
        ? `<expected-${String(r1ExpectedSimTurret)}:${formatSafeValue(g1SimTurretOwn)}>`
        : g1SimTurretOwn,
      run2: r2BadSimTurret
        ? `<expected-${String(r2ExpectedSimTurret)}:${formatSafeValue(g2SimTurretOwn)}>`
        : g2SimTurretOwn,
    });
  }

  const g1SelectedTurretOwn = readOwnField(g1Obj, 'selectedTurretConfirmed');
  const g2SelectedTurretOwn = readOwnField(g2Obj, 'selectedTurretConfirmed');
  const r1BadSelectedTurret =
    r1ModeOwn === 'normal' &&
    isNonEmptyTrimmedString(g1TurretIdOwn) &&
    g1SelectedTurretOwn !== g1TurretIdOwn;
  const r2BadSelectedTurret =
    r2ModeOwn === 'normal' &&
    isNonEmptyTrimmedString(g2TurretIdOwn) &&
    g2SelectedTurretOwn !== g2TurretIdOwn;
  if (
    (r1BadSelectedTurret || r2BadSelectedTurret) &&
    !hasMismatch((m) => m.field === 'selectedTurretConfirmed')
  ) {
    safeAppendArray(mismatches, {
      field: 'selectedTurretConfirmed',
      run1: r1BadSelectedTurret
        ? `<expected-${String(g1TurretIdOwn)}:${formatSafeValue(g1SelectedTurretOwn)}>`
        : g1SelectedTurretOwn,
      run2: r2BadSelectedTurret
        ? `<expected-${String(g2TurretIdOwn)}:${formatSafeValue(g2SelectedTurretOwn)}>`
        : g2SelectedTurretOwn,
    });
  }

  const g1StressTargetOwn = readOwnField(g1Obj, 'stressTargetCount');
  const g2StressTargetOwn = readOwnField(g2Obj, 'stressTargetCount');
  const r1BadStressTarget =
    (r1ModeOwn === 'stress' && g1StressTargetOwn !== 200) ||
    (r1ModeOwn === 'normal' &&
      g1StressTargetOwn !== undefined &&
      g1StressTargetOwn !== null &&
      g1StressTargetOwn !== 0);
  const r2BadStressTarget =
    (r2ModeOwn === 'stress' && g2StressTargetOwn !== 200) ||
    (r2ModeOwn === 'normal' &&
      g2StressTargetOwn !== undefined &&
      g2StressTargetOwn !== null &&
      g2StressTargetOwn !== 0);
  if (
    (r1BadStressTarget || r2BadStressTarget) &&
    !hasMismatch((m) => m.field === 'stressTargetCount')
  ) {
    safeAppendArray(mismatches, {
      field: 'stressTargetCount',
      run1: r1BadStressTarget
        ? `<invalid-for-${String(r1ModeOwn)}:${formatSafeValue(g1StressTargetOwn)}>`
        : g1StressTargetOwn ?? null,
      run2: r2BadStressTarget
        ? `<invalid-for-${String(r2ModeOwn)}:${formatSafeValue(g2StressTargetOwn)}>`
        : g2StressTargetOwn ?? null,
    });
  }

  const resolveEffectiveMinTide = (a: unknown, b: unknown, c: unknown): number => {
    const candidates = [a, b, c];
    let maxJump = 1;
    for (let ci = 0; ci < candidates.length; ci += 1) {
      const v = candidates[ci];
      if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 2 && v > maxJump) {
        maxJump = v;
      }
    }
    return maxJump;
  };
  const r1EffectiveStartTide = resolveEffectiveMinTide(
    g1StartTideOwn,
    g1ReqStartTideOwn,
    e1StartTideOwn,
  );
  const r2EffectiveStartTide = resolveEffectiveMinTide(
    g2StartTideOwn,
    g2ReqStartTideOwn,
    e2StartTideOwn,
  );
  const g1FinalTideOwn = readOwnField(g1Obj, 'finalTide');
  const g2FinalTideOwn = readOwnField(g2Obj, 'finalTide');
  const r1FinalBelowStart =
    isPositiveInt(g1FinalTideOwn) &&
    r1EffectiveStartTide >= 2 &&
    g1FinalTideOwn < r1EffectiveStartTide;
  const r2FinalBelowStart =
    isPositiveInt(g2FinalTideOwn) &&
    r2EffectiveStartTide >= 2 &&
    g2FinalTideOwn < r2EffectiveStartTide;
  if ((r1FinalBelowStart || r2FinalBelowStart) && !hasMismatch((m) => m.field === 'finalTide')) {
    safeAppendArray(mismatches, {
      field: 'finalTide',
      run1: r1FinalBelowStart
        ? `<below-startTide:${g1FinalTideOwn}<${r1EffectiveStartTide}>`
        : g1FinalTideOwn,
      run2: r2FinalBelowStart
        ? `<below-startTide:${g2FinalTideOwn}<${r2EffectiveStartTide}>`
        : g2FinalTideOwn,
    });
  }

  const r1RendererType = readOwnField(e1Obj, 'rendererType');
  const r2RendererType = readOwnField(e2Obj, 'rendererType');
  const r1WebglRenderer = readOwnField(e1Obj, 'webglRenderer');
  const r2WebglRenderer = readOwnField(e2Obj, 'webglRenderer');
  const r1MissingWebglRenderer =
    (r1RendererType === 'webgl2' || r1RendererType === 'webgl') && r1WebglRenderer === null;
  const r2MissingWebglRenderer =
    (r2RendererType === 'webgl2' || r2RendererType === 'webgl') && r2WebglRenderer === null;
  const r1DisallowedCanvas2dWebgl = r1RendererType === 'canvas2d' && r1WebglRenderer !== null;
  const r2DisallowedCanvas2dWebgl = r2RendererType === 'canvas2d' && r2WebglRenderer !== null;
  if (
    (r1MissingWebglRenderer ||
      r2MissingWebglRenderer ||
      r1DisallowedCanvas2dWebgl ||
      r2DisallowedCanvas2dWebgl) &&
    !hasMismatch((m) => m.field === 'environment.webglRenderer')
  ) {
    safeAppendArray(mismatches, {
      field: 'environment.webglRenderer',
      run1: r1MissingWebglRenderer
        ? `<missing-for-${String(r1RendererType)}>`
        : r1DisallowedCanvas2dWebgl
          ? `<disallowed-for-canvas2d:${formatSafeValue(r1WebglRenderer)}>`
          : r1WebglRenderer,
      run2: r2MissingWebglRenderer
        ? `<missing-for-${String(r2RendererType)}>`
        : r2DisallowedCanvas2dWebgl
          ? `<disallowed-for-canvas2d:${formatSafeValue(r2WebglRenderer)}>`
          : r2WebglRenderer,
    });
  }

  const r1WebglVendor = readOwnField(e1Obj, 'webglVendor');
  const r2WebglVendor = readOwnField(e2Obj, 'webglVendor');
  const r1DisallowedCanvas2dVendor = r1RendererType === 'canvas2d' && r1WebglVendor !== null;
  const r2DisallowedCanvas2dVendor = r2RendererType === 'canvas2d' && r2WebglVendor !== null;
  if (
    (r1DisallowedCanvas2dVendor || r2DisallowedCanvas2dVendor) &&
    !hasMismatch((m) => m.field === 'environment.webglVendor')
  ) {
    safeAppendArray(mismatches, {
      field: 'environment.webglVendor',
      run1: r1DisallowedCanvas2dVendor
        ? `<disallowed-for-canvas2d:${formatSafeValue(r1WebglVendor)}>`
        : r1WebglVendor,
      run2: r2DisallowedCanvas2dVendor
        ? `<disallowed-for-canvas2d:${formatSafeValue(r2WebglVendor)}>`
        : r2WebglVendor,
    });
  }

  // [R85-2 / R90-6] Validate environment.timerResolutionMs against crossOriginIsolated on both runs
  // (fail-closed on paired invalid/missing) AND enforce symmetric cross-run <= 2.0x ratio parity.
  const leftHasTimerRes = hasOwnField(e1Obj, 'timerResolutionMs');
  const rightHasTimerRes = hasOwnField(e2Obj, 'timerResolutionMs');
  const e1CoiOwn = readOwnField(e1Obj, 'crossOriginIsolated');
  const e2CoiOwn = readOwnField(e2Obj, 'crossOriginIsolated');
  const rawTimer1 = leftHasTimerRes ? readOwnField(e1Obj, 'timerResolutionMs') : undefined;
  const rawTimer2 = rightHasTimerRes ? readOwnField(e2Obj, 'timerResolutionMs') : undefined;
  const timer1Valid = leftHasTimerRes && isValidTimerResolutionMs(e1CoiOwn, rawTimer1);
  const timer2Valid = rightHasTimerRes && isValidTimerResolutionMs(e2CoiOwn, rawTimer2);
  if (!timer1Valid || !timer2Valid) {
    safeAppendArray(mismatches, {
      field: 'environment.timerResolutionMs',
      run1: timer1Valid
        ? rawTimer1
        : leftHasTimerRes
          ? `<invalid-for-coi-${formatSafeValue(e1CoiOwn)}:${formatSafeValue(rawTimer1)}>`
          : '<missing>',
      run2: timer2Valid
        ? rawTimer2
        : rightHasTimerRes
          ? `<invalid-for-coi-${formatSafeValue(e2CoiOwn)}:${formatSafeValue(rawTimer2)}>`
          : '<missing>',
    });
  } else if (
    isValidTimerResolutionMs(e1CoiOwn, rawTimer1) &&
    isValidTimerResolutionMs(e2CoiOwn, rawTimer2)
  ) {
    const minTimer = Math.min(rawTimer1, rawTimer2);
    const maxTimer = Math.max(rawTimer1, rawTimer2);
    if (minTimer > 0 && maxTimer / minTimer > 2.0 + 1e-9) {
      safeAppendArray(mismatches, {
        field: 'environment.timerResolutionMs',
        run1: rawTimer1,
        run2: rawTimer2,
      });
    }
  }

  const leftHasChromeFlags = hasOwnField(e1Obj, 'chromeFlags');
  const rightHasChromeFlags = hasOwnField(e2Obj, 'chromeFlags');
  const rawFlags1 = leftHasChromeFlags
    ? (readOwnField(e1Obj, 'chromeFlags') as readonly string[] | null | undefined)
    : undefined;
  const rawFlags2 = rightHasChromeFlags
    ? (readOwnField(e2Obj, 'chromeFlags') as readonly string[] | null | undefined)
    : undefined;
  const flags1Valid = leftHasChromeFlags && hasValidChromeFlags(rawFlags1);
  const flags2Valid = rightHasChromeFlags && hasValidChromeFlags(rawFlags2);
  if (!flags1Valid || !flags2Valid) {
    safeAppendArray(mismatches, {
      field: 'environment.chromeFlags',
      run1: flags1Valid
        ? normalizeComparableChromeFlags(rawFlags1)
        : leftHasChromeFlags
          ? `<invalid:${formatSafeValue(rawFlags1)}>`
          : '<missing>',
      run2: flags2Valid
        ? normalizeComparableChromeFlags(rawFlags2)
        : rightHasChromeFlags
          ? `<invalid:${formatSafeValue(rawFlags2)}>`
          : '<missing>',
    });
  } else {
    const normFlags1 = normalizeComparableChromeFlags(rawFlags1);
    const normFlags2 = normalizeComparableChromeFlags(rawFlags2);
    if (normFlags1 !== normFlags2) {
      safeAppendArray(mismatches, {
        field: 'environment.chromeFlags',
        run1: normFlags1,
        run2: normFlags2,
      });
    }
  }

  // [R67-4] Strict own-property & domain parity check on environment.viewport (blocks desktop vs --mobile / DPR mixups)
  const leftHasViewport = hasOwnField(e1Obj, 'viewport');
  const rightHasViewport = hasOwnField(e2Obj, 'viewport');
  const rawVp1 = leftHasViewport ? readOwnField(e1Obj, 'viewport') : undefined;
  const rawVp2 = rightHasViewport ? readOwnField(e2Obj, 'viewport') : undefined;
  const vp1 = isPlainObject(rawVp1) ? rawVp1 : null;
  const vp2 = isPlainObject(rawVp2) ? rawVp2 : null;
  if (vp1 === null || vp2 === null) {
    safeAppendArray(mismatches, {
      field: 'environment.viewport',
      run1: vp1 !== null ? vp1 : leftHasViewport ? `<invalid:${formatSafeValue(rawVp1)}>` : '<missing>',
      run2: vp2 !== null ? vp2 : rightHasViewport ? `<invalid:${formatSafeValue(rawVp2)}>` : '<missing>',
    });
  } else {
    const viewportNumKeys = [
      'width',
      'height',
      'dpr',
      'backingWidth',
      'backingHeight',
      'textResolution',
    ] as const;
    for (let vi = 0; vi < viewportNumKeys.length; vi += 1) {
      const key = viewportNumKeys[vi]!;
      const field = `environment.viewport.${key}`;
      const leftHasOwn = hasOwnField(vp1, key);
      const rightHasOwn = hasOwnField(vp2, key);
      if (!leftHasOwn || !rightHasOwn) {
        safeAppendArray(mismatches, {
          field,
          run1: leftHasOwn ? readOwnField(vp1, key) : '<missing>',
          run2: rightHasOwn ? readOwnField(vp2, key) : '<missing>',
        });
        continue;
      }
      const v1 = readOwnField(vp1, key);
      const v2 = readOwnField(vp2, key);
      const v1Valid = isPosFinite(v1);
      const v2Valid = isPosFinite(v2);
      if (!v1Valid || !v2Valid) {
        safeAppendArray(mismatches, {
          field,
          run1: v1Valid ? v1 : `<invalid:${formatSafeValue(v1)}>`,
          run2: v2Valid ? v2 : `<invalid:${formatSafeValue(v2)}>`,
        });
        continue;
      }
      if (v1 !== v2) {
        safeAppendArray(mismatches, { field, run1: v1, run2: v2 });
      }
    }
    const vp1Mobile = readOwnViewportMobile(vp1);
    const vp2Mobile = readOwnViewportMobile(vp2);
    if (!vp1Mobile.valid || !vp2Mobile.valid) {
      safeAppendArray(mismatches, {
        field: 'environment.viewport.mobile',
        run1: vp1Mobile.valid ? vp1Mobile.value : `<invalid:${formatSafeValue(vp1Mobile.raw)}>`,
        run2: vp2Mobile.valid ? vp2Mobile.value : `<invalid:${formatSafeValue(vp2Mobile.raw)}>`,
      });
    } else if (vp1Mobile.value !== vp2Mobile.value) {
      safeAppendArray(mismatches, {
        field: 'environment.viewport.mobile',
        run1: vp1Mobile.value,
        run2: vp2Mobile.value,
      });
    }
  }

  // [R87-4] Strict own-property & domain parity check on environment.reducedMotion
  const rm1 = readOwnReducedMotion(e1Obj);
  const rm2 = readOwnReducedMotion(e2Obj);
  if (!rm1.valid || !rm2.valid) {
    safeAppendArray(mismatches, {
      field: 'environment.reducedMotion',
      run1: !rm1.present
        ? '<missing>'
        : rm1.valid
          ? rm1.value
          : `<invalid:${formatSafeValue(rm1.raw)}>`,
      run2: !rm2.present
        ? '<missing>'
        : rm2.valid
          ? rm2.value
          : `<invalid:${formatSafeValue(rm2.raw)}>`,
    });
  } else if (rm1.present !== rm2.present || rm1.value !== rm2.value) {
    safeAppendArray(mismatches, {
      field: 'environment.reducedMotion',
      run1: rm1.present ? rm1.value : '<missing>',
      run2: rm2.present ? rm2.value : '<missing>',
    });
  }

  // [R92-4 Part 2 / R106-5] Strict own-property format, phaserMode coupling & cross-run parity on environment.phaserSlimHash,
  // plus environment.gitDirty <-> Boolean(gameDirty || qaHarnessDirty) coupling and format validation on environment.viteReusePath
  const sh1 = readOwnPhaserSlimHash(e1Obj);
  const sh2 = readOwnPhaserSlimHash(e2Obj);
  const r1HasGameTreeHash = isNonEmptyTrimmedString(readOwnField(e1Obj, 'gameTreeHash'));
  const r2HasGameTreeHash = isNonEmptyTrimmedString(readOwnField(e2Obj, 'gameTreeHash'));
  const r1PhaserMode = readOwnField(e1Obj, 'phaserMode');
  const r2PhaserMode = readOwnField(e2Obj, 'phaserMode');
  const sh1CouplingErr = validatePhaserSlimHashModeCoupling(r1PhaserMode, sh1, r1HasGameTreeHash);
  const sh2CouplingErr = validatePhaserSlimHashModeCoupling(r2PhaserMode, sh2, r2HasGameTreeHash);
  const sh1Ok = sh1.valid && sh1CouplingErr === null;
  const sh2Ok = sh2.valid && sh2CouplingErr === null;
  if (!sh1Ok || !sh2Ok) {
    safeAppendArray(mismatches, {
      field: 'environment.phaserSlimHash',
      run1: !sh1.present
        ? '<missing>'
        : sh1Ok
          ? sh1.value
          : !sh1.valid
            ? `<invalid:${formatSafeValue(sh1.raw)}>`
            : `<invalid-for-phaserMode-${formatSafeValue(r1PhaserMode)}:${formatSafeValue(sh1.value)}>`,
      run2: !sh2.present
        ? '<missing>'
        : sh2Ok
          ? sh2.value
          : !sh2.valid
            ? `<invalid:${formatSafeValue(sh2.raw)}>`
            : `<invalid-for-phaserMode-${formatSafeValue(r2PhaserMode)}:${formatSafeValue(sh2.value)}>`,
    });
  } else if (sh1.present !== sh2.present || sh1.value !== sh2.value) {
    safeAppendArray(mismatches, {
      field: 'environment.phaserSlimHash',
      run1: sh1.present ? sh1.value : '<missing>',
      run2: sh2.present ? sh2.value : '<missing>',
    });
  }
  const r1HasGitDirty = hasOwnField(e1Obj, 'gitDirty');
  const r2HasGitDirty = hasOwnField(e2Obj, 'gitDirty');
  const r1GitDirty = r1HasGitDirty ? readOwnField(e1Obj, 'gitDirty') : undefined;
  const r2GitDirty = r2HasGitDirty ? readOwnField(e2Obj, 'gitDirty') : undefined;
  const r1GameDirty = readOwnField(e1Obj, 'gameDirty');
  const r2GameDirty = readOwnField(e2Obj, 'gameDirty');
  const r1QaDirty = readOwnField(e1Obj, 'qaHarnessDirty');
  const r2QaDirty = readOwnField(e2Obj, 'qaHarnessDirty');
  const r1GitDirtyTypeBad =
    r1HasGitDirty && r1GitDirty !== null && typeof r1GitDirty !== 'boolean';
  const r2GitDirtyTypeBad =
    r2HasGitDirty && r2GitDirty !== null && typeof r2GitDirty !== 'boolean';
  const r1GitDirtyCouplingErr =
    r1HasGitDirty && !r1GitDirtyTypeBad
      ? getGitDirtyCouplingError(r1GitDirty, r1GameDirty, r1QaDirty)
      : null;
  const r2GitDirtyCouplingErr =
    r2HasGitDirty && !r2GitDirtyTypeBad
      ? getGitDirtyCouplingError(r2GitDirty, r2GameDirty, r2QaDirty)
      : null;
  if (
    r1GitDirtyTypeBad ||
    r2GitDirtyTypeBad ||
    r1GitDirtyCouplingErr !== null ||
    r2GitDirtyCouplingErr !== null
  ) {
    safeAppendArray(mismatches, {
      field: 'environment.gitDirty',
      run1: r1GitDirtyTypeBad
        ? `<invalid:${formatSafeValue(r1GitDirty)}>`
        : r1GitDirtyCouplingErr !== null
          ? `<mismatches-dirty-flags:${formatSafeValue(r1GitDirty)}>`
          : r1HasGitDirty
            ? r1GitDirty
            : '<missing>',
      run2: r2GitDirtyTypeBad
        ? `<invalid:${formatSafeValue(r2GitDirty)}>`
        : r2GitDirtyCouplingErr !== null
          ? `<mismatches-dirty-flags:${formatSafeValue(r2GitDirty)}>`
          : r2HasGitDirty
            ? r2GitDirty
            : '<missing>',
    });
  } else if (r1HasGitDirty !== r2HasGitDirty || r1GitDirty !== r2GitDirty) {
    safeAppendArray(mismatches, {
      field: 'environment.gitDirty',
      run1: r1HasGitDirty ? r1GitDirty : '<missing>',
      run2: r2HasGitDirty ? r2GitDirty : '<missing>',
    });
  }

  // [R112-5] Mirror pace<->chromeFlags, viewport<->--window-size, and url<->{mode,noHitstop,seed,startTide} coupling in compareDeterminism
  const r1PaceFlagsErr = validatePaceChromeFlagsCoupling(readOwnField(e1Obj, 'pace'), rawFlags1);
  const r2PaceFlagsErr = validatePaceChromeFlagsCoupling(readOwnField(e2Obj, 'pace'), rawFlags2);
  if (
    (r1PaceFlagsErr !== null || r2PaceFlagsErr !== null) &&
    !hasMismatch((m) => m.field === 'environment.pace')
  ) {
    safeAppendArray(mismatches, {
      field: 'environment.pace',
      run1: r1PaceFlagsErr !== null ? `<chromeFlags-mismatch:${r1PaceFlagsErr}>` : readOwnField(e1Obj, 'pace'),
      run2: r2PaceFlagsErr !== null ? `<chromeFlags-mismatch:${r2PaceFlagsErr}>` : readOwnField(e2Obj, 'pace'),
    });
  }
  const r1VpWsErr = validateViewportWindowSizeCoupling(rawVp1, rawFlags1);
  const r2VpWsErr = validateViewportWindowSizeCoupling(rawVp2, rawFlags2);
  if (
    (r1VpWsErr !== null || r2VpWsErr !== null) &&
    !hasMismatch((m) => m.field === 'environment.viewport')
  ) {
    safeAppendArray(mismatches, {
      field: 'environment.viewport',
      run1: r1VpWsErr !== null ? `<window-size-mismatch:${r1VpWsErr}>` : rawVp1,
      run2: r2VpWsErr !== null ? `<window-size-mismatch:${r2VpWsErr}>` : rawVp2,
    });
  }
  const r1HasUrl = hasOwnField(r1Obj, 'url');
  const r2HasUrl = hasOwnField(r2Obj, 'url');
  const r1UrlRaw = r1HasUrl ? readOwnField(r1Obj, 'url') : undefined;
  const r2UrlRaw = r2HasUrl ? readOwnField(r2Obj, 'url') : undefined;
  const r1UrlOwn = readOwnExactNonBlankString(r1Obj, 'url');
  const r2UrlOwn = readOwnExactNonBlankString(r2Obj, 'url');
  const r1UrlErrs =
    r1UrlOwn !== null
      ? validateUrlRunCoupling(
          r1UrlOwn,
          r1ModeOwn,
          r1NoHitstopOwn,
          g1ReqSeedOwn,
          g1SeedOwn,
          g1StressTargetOwn,
          e1StartTideOwn,
          g1ReqStartTideOwn,
          g1StartTideOwn,
        )
      : [];
  const r2UrlErrs =
    r2UrlOwn !== null
      ? validateUrlRunCoupling(
          r2UrlOwn,
          r2ModeOwn,
          r2NoHitstopOwn,
          g2ReqSeedOwn,
          g2SeedOwn,
          g2StressTargetOwn,
          e2StartTideOwn,
          g2ReqStartTideOwn,
          g2StartTideOwn,
        )
      : [];
  if (r1UrlOwn === null || r2UrlOwn === null || r1UrlErrs.length > 0 || r2UrlErrs.length > 0) {
    safeAppendArray(mismatches, {
      field: 'url',
      run1:
        r1UrlOwn === null
          ? `<invalid:${r1HasUrl ? formatSafeValue(r1UrlRaw) : '<missing>'}>`
          : r1UrlErrs.length > 0
            ? `<coupling-mismatch:${r1UrlErrs[0]}>`
            : r1UrlOwn,
      run2:
        r2UrlOwn === null
          ? `<invalid:${r2HasUrl ? formatSafeValue(r2UrlRaw) : '<missing>'}>`
          : r2UrlErrs.length > 0
            ? `<coupling-mismatch:${r2UrlErrs[0]}>`
            : r2UrlOwn,
    });
  }
  const vr1 = readOwnViteReusePath(e1Obj);
  const vr2 = readOwnViteReusePath(e2Obj);
  if (!vr1.valid || !vr2.valid) {
    safeAppendArray(mismatches, {
      field: 'environment.viteReusePath',
      run1: !vr1.present
        ? '<missing>'
        : vr1.valid
          ? vr1.value
          : `<invalid:${formatSafeValue(vr1.raw)}>`,
      run2: !vr2.present
        ? '<missing>'
        : vr2.valid
          ? vr2.value
          : `<invalid:${formatSafeValue(vr2.raw)}>`,
    });
  }

  // [R88-1] Strict own-property, viewport.mobile coupling & parity check on environment.mobileUserAgent
  const vp1MobileForUa = vp1 !== null ? readOwnViewportMobile(vp1) : null;
  const vp2MobileForUa = vp2 !== null ? readOwnViewportMobile(vp2) : null;
  if (
    vp1MobileForUa !== null &&
    vp2MobileForUa !== null &&
    vp1MobileForUa.valid &&
    vp2MobileForUa.valid
  ) {
    const mua1 = readOwnMobileUserAgent(e1Obj, vp1MobileForUa.value);
    const mua2 = readOwnMobileUserAgent(e2Obj, vp2MobileForUa.value);
    if (!mua1.valid || !mua2.valid) {
      safeAppendArray(mismatches, {
        field: 'environment.mobileUserAgent',
        run1: !mua1.present
          ? '<missing>'
          : mua1.valid
            ? mua1.value
            : `<invalid:${formatSafeValue(mua1.raw)}>`,
        run2: !mua2.present
          ? '<missing>'
          : mua2.valid
            ? mua2.value
            : `<invalid:${formatSafeValue(mua2.raw)}>`,
      });
    } else if (mua1.present !== mua2.present || mua1.value !== mua2.value) {
      safeAppendArray(mismatches, {
        field: 'environment.mobileUserAgent',
        run1: mua1.present ? mua1.value : '<missing>',
        run2: mua2.present ? mua2.value : '<missing>',
      });
    }
  } else if (hasOwnField(e1Obj, 'mobileUserAgent') || hasOwnField(e2Obj, 'mobileUserAgent')) {
    const has1 = hasOwnField(e1Obj, 'mobileUserAgent');
    const has2 = hasOwnField(e2Obj, 'mobileUserAgent');
    const raw1 = has1 ? readOwnField(e1Obj, 'mobileUserAgent') : undefined;
    const raw2 = has2 ? readOwnField(e2Obj, 'mobileUserAgent') : undefined;
    const v1Ok =
      !has1 ||
      (vp1MobileForUa !== null && vp1MobileForUa.valid
        ? readOwnMobileUserAgent(e1Obj, vp1MobileForUa.value).valid
        : raw1 === null || isValidMobileUserAgentString(raw1));
    const v2Ok =
      !has2 ||
      (vp2MobileForUa !== null && vp2MobileForUa.valid
        ? readOwnMobileUserAgent(e2Obj, vp2MobileForUa.value).valid
        : raw2 === null || isValidMobileUserAgentString(raw2));
    if (!v1Ok || !v2Ok || has1 !== has2 || raw1 !== raw2) {
      safeAppendArray(mismatches, {
        field: 'environment.mobileUserAgent',
        run1: !has1 ? '<missing>' : v1Ok ? raw1 : `<invalid:${formatSafeValue(raw1)}>`,
        run2: !has2 ? '<missing>' : v2Ok ? raw2 : `<invalid:${formatSafeValue(raw2)}>`,
      });
    }
  }

  const checkOwnNestedField = <T>(
    key: string,
    compare: (left: T, right: T) => readonly DeterminismMismatch[],
  ): void => {
    const leftHasOwn = hasOwnField(g1Obj, key);
    const rightHasOwn = hasOwnField(g2Obj, key);
    if (!leftHasOwn || !rightHasOwn) {
      safeAppendArray(mismatches, {
        field: key,
        run1: leftHasOwn ? readOwnField(g1Obj, key) : '<missing>',
        run2: rightHasOwn ? readOwnField(g2Obj, key) : '<missing>',
      });
      return;
    }
    safeAppendAllMismatches(mismatches, compare(readOwnField(g1Obj, key) as T, readOwnField(g2Obj, key) as T));
  };

  const g1RenderedFramesOwn = readOwnField(g1Obj, 'renderedFrames');
  const g2RenderedFramesOwn = readOwnField(g2Obj, 'renderedFrames');
  const g1FinalTickOwn = readOwnField(g1Obj, 'finalTick');
  const g2FinalTickOwn = readOwnField(g2Obj, 'finalTick');
  const pickBounds1: UpgradePickValidationBounds = {
    maxFrame:
      typeof g1RenderedFramesOwn === 'number' &&
      Number.isSafeInteger(g1RenderedFramesOwn) &&
      g1RenderedFramesOwn >= 0
        ? g1RenderedFramesOwn
        : null,
    maxTick:
      typeof g1FinalTickOwn === 'number' &&
      Number.isSafeInteger(g1FinalTickOwn) &&
      g1FinalTickOwn >= 0
        ? g1FinalTickOwn
        : null,
    minTide: r1EffectiveStartTide,
    maxTide:
      typeof g1FinalTideOwn === 'number' &&
      Number.isSafeInteger(g1FinalTideOwn) &&
      g1FinalTideOwn >= 1
        ? g1FinalTideOwn
        : null,
  };
  const pickBounds2: UpgradePickValidationBounds = {
    maxFrame:
      typeof g2RenderedFramesOwn === 'number' &&
      Number.isSafeInteger(g2RenderedFramesOwn) &&
      g2RenderedFramesOwn >= 0
        ? g2RenderedFramesOwn
        : null,
    maxTick:
      typeof g2FinalTickOwn === 'number' &&
      Number.isSafeInteger(g2FinalTickOwn) &&
      g2FinalTickOwn >= 0
        ? g2FinalTickOwn
        : null,
    minTide: r2EffectiveStartTide,
    maxTide:
      typeof g2FinalTideOwn === 'number' &&
      Number.isSafeInteger(g2FinalTideOwn) &&
      g2FinalTideOwn >= 1
        ? g2FinalTideOwn
        : null,
  };

  checkOwnNestedField<PlaytestGameplayMetrics['throttleTierFrames']>('throttleTierFrames', (a, b) =>
    compareThrottleTierFrames('throttleTierFrames', a, b),
  );
  checkOwnNestedField<PlaytestGameplayMetrics['upgradesPicked']>('upgradesPicked', (a, b) =>
    compareUpgradePicks(a, b, pickBounds1, pickBounds2),
  );
  checkOwnNestedField<PlaytestGameplayMetrics['appliedUpgrades']>('appliedUpgrades', (a, b) =>
    compareStringList('appliedUpgrades', a, b),
  );
  checkOwnNestedField<PlaytestGameplayMetrics['preAppliedUpgrades']>('preAppliedUpgrades', (a, b) =>
    compareStringList('preAppliedUpgrades', a, b),
  );
  // [R81-4] Mirror normal startTide=null preAppliedUpgrades=[] invariant in compareDeterminism
  const g1PreAppliedOwn = readOwnField(g1Obj, 'preAppliedUpgrades');
  const g2PreAppliedOwn = readOwnField(g2Obj, 'preAppliedUpgrades');
  const run1IllegalNormalPreApplied =
    r1ModeOwn === 'normal' &&
    !run1HasNonNullStartTide &&
    isSafePlainArray(g1PreAppliedOwn) &&
    g1PreAppliedOwn.length > 0;
  const run2IllegalNormalPreApplied =
    r2ModeOwn === 'normal' &&
    !run2HasNonNullStartTide &&
    isSafePlainArray(g2PreAppliedOwn) &&
    g2PreAppliedOwn.length > 0;
  if (
    (run1IllegalNormalPreApplied || run2IllegalNormalPreApplied) &&
    !hasMismatch((m) => m.field === 'preAppliedUpgrades' || m.field.startsWith('preAppliedUpgrades['))
  ) {
    safeAppendArray(mismatches, {
      field: 'preAppliedUpgrades',
      run1: run1IllegalNormalPreApplied
        ? `<disallowed-for-normal-startTide-null:${formatSafeValue(g1PreAppliedOwn)}>`
        : g1PreAppliedOwn,
      run2: run2IllegalNormalPreApplied
        ? `<disallowed-for-normal-startTide-null:${formatSafeValue(g2PreAppliedOwn)}>`
        : g2PreAppliedOwn,
    });
  }

  // [R83-4] Enforce upgradesPickedCount === upgradesPicked.length, stress ban, and appliedUpgrades sequence parity
  const g1UpgradesPickedOwn = readOwnField(g1Obj, 'upgradesPicked');
  const g2UpgradesPickedOwn = readOwnField(g2Obj, 'upgradesPicked');
  const g1UpgradesCountOwn = readOwnField(g1Obj, 'upgradesPickedCount');
  const g2UpgradesCountOwn = readOwnField(g2Obj, 'upgradesPickedCount');
  const g1AppliedOwn = readOwnField(g1Obj, 'appliedUpgrades');
  const g2AppliedOwn = readOwnField(g2Obj, 'appliedUpgrades');
  const r1PickCountMismatch =
    isValidNonNegativeInt(g1UpgradesCountOwn) &&
    isSafePlainArray(g1UpgradesPickedOwn) &&
    g1UpgradesCountOwn !== g1UpgradesPickedOwn.length;
  const r2PickCountMismatch =
    isValidNonNegativeInt(g2UpgradesCountOwn) &&
    isSafePlainArray(g2UpgradesPickedOwn) &&
    g2UpgradesCountOwn !== g2UpgradesPickedOwn.length;
  const r1StressPickCount =
    r1ModeOwn === 'stress' && isValidNonNegativeInt(g1UpgradesCountOwn) && g1UpgradesCountOwn > 0;
  const r2StressPickCount =
    r2ModeOwn === 'stress' && isValidNonNegativeInt(g2UpgradesCountOwn) && g2UpgradesCountOwn > 0;
  if (
    (r1PickCountMismatch || r2PickCountMismatch || r1StressPickCount || r2StressPickCount) &&
    !hasMismatch((m) => m.field === 'upgradesPickedCount')
  ) {
    safeAppendArray(mismatches, {
      field: 'upgradesPickedCount',
      run1: r1StressPickCount
        ? `<disallowed-for-stress:${g1UpgradesCountOwn}>`
        : r1PickCountMismatch
          ? `<mismatches-upgradesPicked.length:${g1UpgradesCountOwn}!=${(g1UpgradesPickedOwn as readonly unknown[]).length}>`
          : g1UpgradesCountOwn,
      run2: r2StressPickCount
        ? `<disallowed-for-stress:${g2UpgradesCountOwn}>`
        : r2PickCountMismatch
          ? `<mismatches-upgradesPicked.length:${g2UpgradesCountOwn}!=${(g2UpgradesPickedOwn as readonly unknown[]).length}>`
          : g2UpgradesCountOwn,
    });
  }
  const r1StressNonEmptyPicks =
    r1ModeOwn === 'stress' && isSafePlainArray(g1UpgradesPickedOwn) && g1UpgradesPickedOwn.length > 0;
  const r2StressNonEmptyPicks =
    r2ModeOwn === 'stress' && isSafePlainArray(g2UpgradesPickedOwn) && g2UpgradesPickedOwn.length > 0;
  if (
    (r1StressNonEmptyPicks || r2StressNonEmptyPicks) &&
    !hasMismatch((m) => m.field === 'upgradesPicked' || m.field.startsWith('upgradesPicked['))
  ) {
    safeAppendArray(mismatches, {
      field: 'upgradesPicked',
      run1: r1StressNonEmptyPicks
        ? `<disallowed-for-stress:${(g1UpgradesPickedOwn as readonly unknown[]).length}>`
        : g1UpgradesPickedOwn,
      run2: r2StressNonEmptyPicks
        ? `<disallowed-for-stress:${(g2UpgradesPickedOwn as readonly unknown[]).length}>`
        : g2UpgradesPickedOwn,
    });
  }
  const hasAppliedSequenceParity = (
    pre: unknown,
    picks: unknown,
    applied: unknown,
  ): boolean | null => {
    if (
      formatInvalidEntityIdListReason(pre) !== null ||
      formatInvalidEntityIdListReason(applied) !== null ||
      !isSafePlainArray(pre) ||
      !isSafePlainArray(applied) ||
      !isSafePlainArray(picks)
    ) {
      return null;
    }
    const pickIds: string[] = [];
    for (let pi = 0; pi < picks.length; pi += 1) {
      if (!Object.prototype.hasOwnProperty.call(picks, pi)) {
        return null;
      }
      const cardId = readOwnExactNonBlankString(picks[pi], 'cardId');
      if (cardId === null) {
        return null;
      }
      safeAppendArray(pickIds, cardId);
    }
    const expectedLen = pre.length + pickIds.length;
    if (applied.length !== expectedLen) {
      return false;
    }
    for (let ui = 0; ui < expectedLen; ui += 1) {
      const expected = ui < pre.length ? pre[ui] : pickIds[ui - pre.length];
      if (applied[ui] !== expected) {
        return false;
      }
    }
    return true;
  };
  const r1AppliedParity = hasAppliedSequenceParity(
    g1PreAppliedOwn,
    g1UpgradesPickedOwn,
    g1AppliedOwn,
  );
  const r2AppliedParity = hasAppliedSequenceParity(
    g2PreAppliedOwn,
    g2UpgradesPickedOwn,
    g2AppliedOwn,
  );
  if (
    (r1AppliedParity === false || r2AppliedParity === false) &&
    !hasMismatch((m) => m.field === 'appliedUpgrades' || m.field.startsWith('appliedUpgrades['))
  ) {
    safeAppendArray(mismatches, {
      field: 'appliedUpgrades',
      run1:
        r1AppliedParity === false
          ? `<sequence-mismatch:${formatSafeValue(g1AppliedOwn)}>`
          : g1AppliedOwn,
      run2:
        r2AppliedParity === false
          ? `<sequence-mismatch:${formatSafeValue(g2AppliedOwn)}>`
          : g2AppliedOwn,
    });
  }

  checkOwnNestedField<PlaytestGameplayMetrics['seenAshlingKinds']>('seenAshlingKinds', (a, b) =>
    compareNumberMap('seenAshlingKinds', a, b),
  );
  checkOwnNestedField<PlaytestGameplayMetrics['offeredCardIds']>('offeredCardIds', (a, b) =>
    compareNumberMap('offeredCardIds', a, b),
  );
  checkOwnNestedField<PlaytestGameplayMetrics['unrecognizedAshlingKinds']>(
    'unrecognizedAshlingKinds',
    (a, b) => compareStringList('unrecognizedAshlingKinds', a, b),
  );
  const g1UnrecAshOwn = readOwnField(g1Obj, 'unrecognizedAshlingKinds');
  const g2UnrecAshOwn = readOwnField(g2Obj, 'unrecognizedAshlingKinds');
  const r1NonEmptyUnrecAsh = isSafePlainArray(g1UnrecAshOwn) && g1UnrecAshOwn.length > 0;
  const r2NonEmptyUnrecAsh = isSafePlainArray(g2UnrecAshOwn) && g2UnrecAshOwn.length > 0;
  if (
    !allowUnrecognizedEntities &&
    (r1NonEmptyUnrecAsh || r2NonEmptyUnrecAsh) &&
    !hasMismatch((m) =>
        m.field === 'unrecognizedAshlingKinds' ||
        m.field.startsWith('unrecognizedAshlingKinds['))
  ) {
    safeAppendArray(mismatches, {
      field: 'unrecognizedAshlingKinds',
      run1: r1NonEmptyUnrecAsh ? `<non-empty:${formatSafeValue(g1UnrecAshOwn)}>` : g1UnrecAshOwn,
      run2: r2NonEmptyUnrecAsh ? `<non-empty:${formatSafeValue(g2UnrecAshOwn)}>` : g2UnrecAshOwn,
    });
  }
  checkOwnNestedField<PlaytestGameplayMetrics['unrecognizedOfferedCardIds']>(
    'unrecognizedOfferedCardIds',
    (a, b) => compareStringList('unrecognizedOfferedCardIds', a, b),
  );
  const g1UnrecCardsOwn = readOwnField(g1Obj, 'unrecognizedOfferedCardIds');
  const g2UnrecCardsOwn = readOwnField(g2Obj, 'unrecognizedOfferedCardIds');
  const r1NonEmptyUnrecCards = isSafePlainArray(g1UnrecCardsOwn) && g1UnrecCardsOwn.length > 0;
  const r2NonEmptyUnrecCards = isSafePlainArray(g2UnrecCardsOwn) && g2UnrecCardsOwn.length > 0;
  if (
    !allowUnrecognizedEntities &&
    (r1NonEmptyUnrecCards || r2NonEmptyUnrecCards) &&
    !hasMismatch((m) =>
        m.field === 'unrecognizedOfferedCardIds' ||
        m.field.startsWith('unrecognizedOfferedCardIds['))
  ) {
    safeAppendArray(mismatches, {
      field: 'unrecognizedOfferedCardIds',
      run1: r1NonEmptyUnrecCards
        ? `<non-empty:${formatSafeValue(g1UnrecCardsOwn)}>`
        : g1UnrecCardsOwn,
      run2: r2NonEmptyUnrecCards
        ? `<non-empty:${formatSafeValue(g2UnrecCardsOwn)}>`
        : g2UnrecCardsOwn,
    });
  }
  checkOwnNestedField<PlaytestGameplayMetrics['peakConcurrentByTide']>(
    'peakConcurrentByTide',
    (a, b) => compareNumberMap('peakConcurrentByTide', a, b),
  );
  checkOwnNestedField<PlaytestGameplayMetrics['bossEncounters']>('bossEncounters', (a, b) =>
    compareBossEncounters(a, b),
  );
  checkOwnNestedField<PlaytestGameplayMetrics['tideTimeline']>('tideTimeline', (a, b) =>
    compareTideTimeline(a, b),
  );
  // [R83-2 / #49 R79-7a] measuredFrames > 0 <=> tideTimeline.length > 0
  const g1MeasuredOwn = readOwnField(g1Obj, 'measuredFrames');
  const g2MeasuredOwn = readOwnField(g2Obj, 'measuredFrames');
  const g1TimelineOwn = readOwnField(g1Obj, 'tideTimeline');
  const g2TimelineOwn = readOwnField(g2Obj, 'tideTimeline');
  const r1BadTimelineCardinality =
    isValidNonNegativeInt(g1MeasuredOwn) &&
    isSafePlainArray(g1TimelineOwn) &&
    ((g1MeasuredOwn > 0 && g1TimelineOwn.length === 0) ||
      (g1MeasuredOwn === 0 && g1TimelineOwn.length > 0));
  const r2BadTimelineCardinality =
    isValidNonNegativeInt(g2MeasuredOwn) &&
    isSafePlainArray(g2TimelineOwn) &&
    ((g2MeasuredOwn > 0 && g2TimelineOwn.length === 0) ||
      (g2MeasuredOwn === 0 && g2TimelineOwn.length > 0));
  if (
    (r1BadTimelineCardinality || r2BadTimelineCardinality) &&
    !hasMismatch((m) => m.field === 'tideTimeline' || m.field === 'tideTimeline.length')
  ) {
    safeAppendArray(mismatches, {
      field: 'tideTimeline',
      run1: r1BadTimelineCardinality
        ? `<length-${(g1TimelineOwn as readonly unknown[]).length}-for-measuredFrames-${String(g1MeasuredOwn)}>`
        : g1TimelineOwn,
      run2: r2BadTimelineCardinality
        ? `<length-${(g2TimelineOwn as readonly unknown[]).length}-for-measuredFrames-${String(g2MeasuredOwn)}>`
        : g2TimelineOwn,
    });
  }
  checkOwnNestedField<PlaytestGameplayMetrics['deathContext']>('deathContext', (a, b) =>
    compareDeathContext(a, b),
  );

  // [R85-1] Paired core gameplay validity: HP/outcome bounds, frame ledger, throttle/redline/overheat, boss & deathContext consistency
  const r1HpIssues = validateOutcomeHpBounds(run1, 'run1', { enforceDefeatZeroHp: true });
  const r2HpIssues = validateOutcomeHpBounds(run2, 'run2', { enforceDefeatZeroHp: true });
  if (r1HpIssues.length > 0 || r2HpIssues.length > 0) {
    safeAppendArray(mismatches, {
      field: 'outcomeHpBounds',
      run1: r1HpIssues.length > 0 ? r1HpIssues : null,
      run2: r2HpIssues.length > 0 ? r2HpIssues : null,
    });
  }

  const g1WarmupOwn = readOwnField(g1Obj, 'warmupFrames');
  const g2WarmupOwn = readOwnField(g2Obj, 'warmupFrames');
  const r1RenderedIssues = validateGameplayRenderedFramesBounds(
    r1ModeOwn,
    g1OutcomeOwn,
    g1RenderedFramesOwn,
    g1WarmupOwn,
    g1MeasuredOwn,
    'run1',
  );
  const r2RenderedIssues = validateGameplayRenderedFramesBounds(
    r2ModeOwn,
    g2OutcomeOwn,
    g2RenderedFramesOwn,
    g2WarmupOwn,
    g2MeasuredOwn,
    'run2',
  );
  if (
    (r1RenderedIssues.length > 0 || r2RenderedIssues.length > 0) &&
    !hasMismatch((m) => m.field === 'renderedFrames')
  ) {
    safeAppendArray(mismatches, {
      field: 'renderedFrames',
      run1: r1RenderedIssues.length > 0 ? r1RenderedIssues : g1RenderedFramesOwn,
      run2: r2RenderedIssues.length > 0 ? r2RenderedIssues : g2RenderedFramesOwn,
    });
  }

  const g1CombatFramesOwn = readOwnField(g1Obj, 'combatFrames');
  const g2CombatFramesOwn = readOwnField(g2Obj, 'combatFrames');
  const r1CombatExceedsMeasured =
    isValidNonNegativeInt(g1CombatFramesOwn) &&
    isValidNonNegativeInt(g1MeasuredOwn) &&
    g1CombatFramesOwn > g1MeasuredOwn;
  const r2CombatExceedsMeasured =
    isValidNonNegativeInt(g2CombatFramesOwn) &&
    isValidNonNegativeInt(g2MeasuredOwn) &&
    g2CombatFramesOwn > g2MeasuredOwn;
  const r1TerminalZeroCombat =
    (g1OutcomeOwn === 'victory' ||
      g1OutcomeOwn === 'defeat' ||
      g1OutcomeOwn === 'stress_complete') &&
    isValidNonNegativeInt(g1CombatFramesOwn) &&
    g1CombatFramesOwn === 0;
  const r2TerminalZeroCombat =
    (g2OutcomeOwn === 'victory' ||
      g2OutcomeOwn === 'defeat' ||
      g2OutcomeOwn === 'stress_complete') &&
    isValidNonNegativeInt(g2CombatFramesOwn) &&
    g2CombatFramesOwn === 0;
  if (
    (r1CombatExceedsMeasured ||
      r2CombatExceedsMeasured ||
      r1TerminalZeroCombat ||
      r2TerminalZeroCombat) &&
    !hasMismatch((m) => m.field === 'combatFrames')
  ) {
    safeAppendArray(mismatches, {
      field: 'combatFrames',
      run1: r1CombatExceedsMeasured
        ? `<exceeds-measuredFrames:${g1CombatFramesOwn}>${g1MeasuredOwn}>`
        : r1TerminalZeroCombat
          ? `<zero-for-${String(g1OutcomeOwn)}>`
          : g1CombatFramesOwn,
      run2: r2CombatExceedsMeasured
        ? `<exceeds-measuredFrames:${g2CombatFramesOwn}>${g2MeasuredOwn}>`
        : r2TerminalZeroCombat
          ? `<zero-for-${String(g2OutcomeOwn)}>`
          : g2CombatFramesOwn,
    });
  }

  const r1ThrottleIssues = validateThrottleAndRedlineConsistency(run1, 'run1');
  const r2ThrottleIssues = validateThrottleAndRedlineConsistency(run2, 'run2');
  if (r1ThrottleIssues.length > 0 || r2ThrottleIssues.length > 0) {
    safeAppendArray(mismatches, {
      field: 'throttleAndRedlineConsistency',
      run1: r1ThrottleIssues.length > 0 ? r1ThrottleIssues : null,
      run2: r2ThrottleIssues.length > 0 ? r2ThrottleIssues : null,
    });
  }

  const g1BossEncounteredOwn = readOwnField(g1Obj, 'bossEncountered');
  const g2BossEncounteredOwn = readOwnField(g2Obj, 'bossEncountered');
  const g1BossEncountersOwn = readOwnField(g1Obj, 'bossEncounters');
  const g2BossEncountersOwn = readOwnField(g2Obj, 'bossEncounters');
  const r1BossDesync =
    typeof g1BossEncounteredOwn === 'boolean' &&
    isSafePlainArray(g1BossEncountersOwn) &&
    g1BossEncounteredOwn !== (g1BossEncountersOwn.length > 0);
  const r2BossDesync =
    typeof g2BossEncounteredOwn === 'boolean' &&
    isSafePlainArray(g2BossEncountersOwn) &&
    g2BossEncounteredOwn !== (g2BossEncountersOwn.length > 0);
  if (
    (r1BossDesync || r2BossDesync) &&
    !hasMismatch((m) => m.field === 'bossEncountered')
  ) {
    safeAppendArray(mismatches, {
      field: 'bossEncountered',
      run1: r1BossDesync
        ? `<mismatches-bossEncounters.length:${String(g1BossEncounteredOwn)}/${(g1BossEncountersOwn as readonly unknown[]).length}>`
        : g1BossEncounteredOwn,
      run2: r2BossDesync
        ? `<mismatches-bossEncounters.length:${String(g2BossEncounteredOwn)}/${(g2BossEncountersOwn as readonly unknown[]).length}>`
        : g2BossEncounteredOwn,
    });
  }

  // [R90-8b] Bidirectional bossDisplayName <-> bossEncountered binding
  const g1BossNameOwn = readOwnField(g1Obj, 'bossDisplayName');
  const g2BossNameOwn = readOwnField(g2Obj, 'bossDisplayName');
  const r1BadBossName =
    (g1BossEncounteredOwn === false && g1BossNameOwn !== null && g1BossNameOwn !== undefined) ||
    (g1BossEncounteredOwn === true && g1BossNameOwn === null);
  const r2BadBossName =
    (g2BossEncounteredOwn === false && g2BossNameOwn !== null && g2BossNameOwn !== undefined) ||
    (g2BossEncounteredOwn === true && g2BossNameOwn === null);
  if (
    (r1BadBossName || r2BadBossName) &&
    !hasMismatch((m) => m.field === 'bossDisplayName')
  ) {
    safeAppendArray(mismatches, {
      field: 'bossDisplayName',
      run1: r1BadBossName
        ? g1BossEncounteredOwn === true
          ? '<required-for-bossEncountered:null>'
          : `<disallowed-when-bossEncountered-false:${formatSafeValue(g1BossNameOwn)}>`
        : g1BossNameOwn,
      run2: r2BadBossName
        ? g2BossEncounteredOwn === true
          ? '<required-for-bossEncountered:null>'
          : `<disallowed-when-bossEncountered-false:${formatSafeValue(g2BossNameOwn)}>`
        : g2BossNameOwn,
    });
  }

  // [R85-1 / R90-8a] Outcome <-> deathContext bidirectional coupling (non-defeat forbids non-null; defeat requires non-null)
  const g1DeathCtxOwn = readOwnField(g1Obj, 'deathContext');
  const g2DeathCtxOwn = readOwnField(g2Obj, 'deathContext');
  const r1BadDeathCtxOutcome =
    (g1OutcomeOwn === 'victory' ||
      g1OutcomeOwn === 'stress_complete' ||
      g1OutcomeOwn === 'timeout') &&
    g1DeathCtxOwn !== null &&
    g1DeathCtxOwn !== undefined;
  const r2BadDeathCtxOutcome =
    (g2OutcomeOwn === 'victory' ||
      g2OutcomeOwn === 'stress_complete' ||
      g2OutcomeOwn === 'timeout') &&
    g2DeathCtxOwn !== null &&
    g2DeathCtxOwn !== undefined;
  const r1MissingDefeatDeathCtx = g1OutcomeOwn === 'defeat' && g1DeathCtxOwn === null;
  const r2MissingDefeatDeathCtx = g2OutcomeOwn === 'defeat' && g2DeathCtxOwn === null;
  if (
    (r1BadDeathCtxOutcome ||
      r2BadDeathCtxOutcome ||
      r1MissingDefeatDeathCtx ||
      r2MissingDefeatDeathCtx) &&
    !hasMismatch((m) => m.field === 'deathContext' || m.field.startsWith('deathContext.'))
  ) {
    safeAppendArray(mismatches, {
      field: 'deathContext',
      run1: r1BadDeathCtxOutcome
        ? `<disallowed-for-${String(g1OutcomeOwn)}>`
        : r1MissingDefeatDeathCtx
          ? '<required-for-defeat:null>'
          : g1DeathCtxOwn,
      run2: r2BadDeathCtxOutcome
        ? `<disallowed-for-${String(g2OutcomeOwn)}>`
        : r2MissingDefeatDeathCtx
          ? '<required-for-defeat:null>'
          : g2DeathCtxOwn,
    });
  }

  // [R94-6] Shared run-level cross-field boss & deathContext invariants (tick<=finalTick, tide<=finalTide, bossAlive=>bossEncountered, etc.)
  const hasBossOrDeathMismatch = hasMismatch((m) =>
      m.field === 'bossEncountered' ||
      m.field === 'bossDisplayName' ||
      m.field === 'bossEncounters' ||
      m.field.startsWith('bossEncounters[') ||
      m.field === 'bossEncounters.length' ||
      m.field === 'deathContext' ||
      m.field.startsWith('deathContext.'));
  if (!hasBossOrDeathMismatch) {
    const r1BossDeathIssues = validateBossAndDeathContextIntegrity(run1, 'run1', {
      requireDeathContextOnDefeat: true,
      requireSeenAshlingKinds: true,
    });
    const r2BossDeathIssues = validateBossAndDeathContextIntegrity(run2, 'run2', {
      requireDeathContextOnDefeat: true,
      requireSeenAshlingKinds: true,
    });
    if (r1BossDeathIssues.length > 0 || r2BossDeathIssues.length > 0) {
      const combinedBossDeathIssues: string[] = [];
      safeAppendAll(combinedBossDeathIssues, r1BossDeathIssues);
      safeAppendAll(combinedBossDeathIssues, r2BossDeathIssues);
      let mentionsDeath = false;
      for (let bi = 0; bi < combinedBossDeathIssues.length; bi += 1) {
        if (
          Object.prototype.hasOwnProperty.call(combinedBossDeathIssues, bi) &&
          combinedBossDeathIssues[bi]!.includes('deathContext')
        ) {
          mentionsDeath = true;
          break;
        }
      }
      safeAppendArray(mismatches, {
        field: mentionsDeath ? 'deathContext.integrity' : 'bossEncounters.integrity',
        run1: r1BossDeathIssues.length > 0 ? r1BossDeathIssues : null,
        run2: r2BossDeathIssues.length > 0 ? r2BossDeathIssues : null,
      });
    }
  }

  // [R106-6] Direct compareDeterminism MUST reject vacuous normal-mode timeout runs without observed combat execution
  const r1TimeoutExecIssues = collectZeroCombatNormalTimeoutIssues(run1, 'run1');
  const r2TimeoutExecIssues = collectZeroCombatNormalTimeoutIssues(run2, 'run2');
  if (r1TimeoutExecIssues.length > 0 || r2TimeoutExecIssues.length > 0) {
    safeAppendArray(mismatches, {
      field: 'timeoutObservedCombatExecution',
      run1: r1TimeoutExecIssues.length > 0 ? r1TimeoutExecIssues : null,
      run2: r2TimeoutExecIssues.length > 0 ? r2TimeoutExecIssues : null,
    });
  }

  // [R86-4] Recomputed difficultyGate truth parity across paired determinism runs
  const r1DgIssues = validateDifficultyGateIntegrity(run1, 'run1');
  const r2DgIssues = validateDifficultyGateIntegrity(run2, 'run2');
  if (r1DgIssues.length > 0 || r2DgIssues.length > 0) {
    safeAppendArray(mismatches, {
      field: 'difficultyGate',
      run1: r1DgIssues.length > 0 ? r1DgIssues : null,
      run2: r2DgIssues.length > 0 ? r2DgIssues : null,
    });
  }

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
  const {
    hpByTide,
    hpLostThroughTide9,
    hpLostThroughTide10,
    roundedLossThroughT9,
    roundedLossThroughT10,
    sawAnyTideUpTo9,
    sawAnyTideUpTo10,
    hasAnyDamageThroughT9,
    hasAnyDamageThroughT10,
    missingTidesT1ToT9,
    missingTidesT1ToT10,
  } = summarizeDifficultyGateTimeline(readOwnField(gameplay, 'tideTimeline'));

  const formatLossDisplay = (rounded: number, raw: number): number =>
    rounded > 0 ? rounded : raw > 0 ? Number(raw.toPrecision(3)) : 0;

  const effectiveStartTide = resolveDifficultyGateEffectiveStartTide(gameplay);
  const ownWarmupFrames = readOwnField(gameplay, 'warmupFrames');
  const hasWarmupTruncation =
    isValidSafeNonNegativeInt(ownWarmupFrames) && ownWarmupFrames > 0;
  if (mode !== 'normal' || effectiveStartTide !== null || hasWarmupTruncation) {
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
  const ownSeed = readOwnField(gameplay, 'seed');
  const ownRequestedSeed = readOwnField(gameplay, 'requestedSeed');
  const seedLabel = formatSafeValue(ownSeed ?? ownRequestedSeed);
  const ownFinalHp = readOwnField(gameplay, 'finalHp');
  const ownMaxHp = readOwnField(gameplay, 'maxHp');
  const ownFinalTide = readOwnField(gameplay, 'finalTide');
  const ownOutcome = readOwnField(gameplay, 'outcome');
  const ownPolicy = readOwnField(gameplay, 'policy');
  const ownTurretId = readOwnField(gameplay, 'turretId');
  const ownOverheatCount = readOwnField(gameplay, 'overheatCount');
  const ownFinalTick = readOwnField(gameplay, 'finalTick');
  const ownKills = readOwnField(gameplay, 'kills');
  const hpSummary =
    typeof ownFinalHp === 'number' &&
    Number.isFinite(ownFinalHp) &&
    typeof ownMaxHp === 'number' &&
    Number.isFinite(ownMaxHp)
      ? `${ownFinalHp}/${ownMaxHp}`
      : 'full';

  // Alarm 1..4: Dumb tier T1..T9 / T1..T10 pressure gates (fail-closed if contiguous T1..T10 tideTimeline evidence is missing/corrupted)
  const validFinalTide = typeof ownFinalTide === 'number' && Number.isFinite(ownFinalTide);
  const clearedTide10 =
    validFinalTide && (ownFinalTide > 10 || (ownFinalTide === 10 && ownOutcome === 'victory'));
  const maxHpRef =
    typeof ownMaxHp === 'number' && Number.isFinite(ownMaxHp) && ownMaxHp > 0
      ? ownMaxHp
      : 120;

  const hasMissingT1ToT9 = missingTidesT1ToT9.length > 0;
  const hasMissingT1ToT10 = missingTidesT1ToT10.length > 0;
  const missingT9Label = missingTidesT1ToT9.map((t) => `T${t}`).join(',');
  const missingT10Label = missingTidesT1ToT10.map((t) => `T${t}`).join(',');

  if (ownPolicy === 'dumb' && validFinalTide && ownFinalTide >= 10 && hasMissingT1ToT10) {
    if (clearedTide10) {
      if (!hasAnyDamageThroughT10) {
        safeAppendArray(alarms, {
          code: 'dumb_no_damage_past_t10',
          notify: '@tide-sys',
          message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达 T${formatSafeValue(ownFinalTide)} (${formatSafeValue(ownOutcome)}) 但 missing tideTimeline evidence for T1..T10 (missing: ${missingT10Label})，无法证实 T1–T10 承压，按 fail-closed 告警，请 @tide-sys 核查！`,
        });
      } else if (hasMissingT1ToT9 && !hasAnyDamageThroughT9) {
        safeAppendArray(alarms, {
          code: 'dumb_zero_damage_t1_t9',
          notify: '@tide-sys',
          message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达 T${formatSafeValue(ownFinalTide)} (${formatSafeValue(ownOutcome)}) 但 missing tideTimeline evidence for T1..T9 (missing: ${missingT9Label})，无法证实前中盘承压，按 fail-closed 告警，请 @tide-sys 核查！`,
        });
      } else {
        safeAppendArray(alarms, {
          code: 'dumb_low_pressure_t1_t10',
          notify: '@tide-sys',
          message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达 T${formatSafeValue(ownFinalTide)} (${formatSafeValue(ownOutcome)}) 但 missing tideTimeline evidence for T1..T10 (missing: ${missingT10Label})，无法证实 T1–T10 连续承压，按 fail-closed 告警，请 @tide-sys 核查！`,
        });
      }
    } else if (hasMissingT1ToT9) {
      if (!hasAnyDamageThroughT9) {
        safeAppendArray(alarms, {
          code: 'dumb_zero_damage_t1_t9',
          notify: '@tide-sys',
          message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达 T${formatSafeValue(ownFinalTide)} (${formatSafeValue(ownOutcome)}) 但 missing tideTimeline evidence for T1..T9 (missing: ${missingT9Label})，无法证实 T1–T9 承压，按 fail-closed 告警，请 @tide-sys 核查！`,
        });
      } else {
        safeAppendArray(alarms, {
          code: 'dumb_low_pressure_t1_t9',
          notify: '@tide-sys',
          message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达 T${formatSafeValue(ownFinalTide)} (${formatSafeValue(ownOutcome)}) 但 missing tideTimeline evidence for T1..T9 (missing: ${missingT9Label})，无法证实 T1–T9 连续承压，按 fail-closed 告警，请 @tide-sys 核查！`,
        });
      }
    } else {
      // T1..T9 complete, only T10 missing on a finalTide === 10 non-victory run: preserve T1..T9 checks and fail closed on missing T10
      if (sawAnyTideUpTo9 && !hasAnyDamageThroughT9) {
        safeAppendArray(alarms, {
          code: 'dumb_zero_damage_t1_t9',
          notify: '@tide-sys',
          message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档 T1–T9 连续 9 潮 0 掉血（仅到 T10 才开始承压，最终 T${formatSafeValue(ownFinalTide)} ${formatSafeValue(ownOutcome)}），请 @tide-sys 核查前中盘压迫感空心！`,
        });
      } else if (
        sawAnyTideUpTo9 &&
        hasAnyDamageThroughT9 &&
        Number.isFinite(hpLostThroughTide9) &&
        roundedLossThroughT9 !== null &&
        roundedLossThroughT9 <= Math.round(maxHpRef * 0.05)
      ) {
        safeAppendArray(alarms, {
          code: 'dumb_low_pressure_t1_t9',
          notify: '@tide-sys',
          message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达第 10 潮前 T1–T9 累计仅掉血 ${formatLossDisplay(roundedLossThroughT9, hpLostThroughTide9)}（<= 5% 最大耐久 ${maxHpRef}，最终 T${formatSafeValue(ownFinalTide)} ${formatSafeValue(ownOutcome)}），请 @tide-sys 核查前中盘压迫不足！`,
        });
      }
      safeAppendArray(alarms, {
        code: 'dumb_low_pressure_t1_t10',
        notify: '@tide-sys',
        message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达 T${formatSafeValue(ownFinalTide)} (${formatSafeValue(ownOutcome)}) 但 missing tideTimeline evidence for T1..T10 (missing: ${missingT10Label})，无法证实 T10 承压，按 fail-closed 告警，请 @tide-sys 核查！`,
      });
    }
  } else {
    const triggeredNoDamageT10 =
      ownPolicy === 'dumb' &&
      clearedTide10 &&
      sawAnyTideUpTo10 &&
      !hasAnyDamageThroughT10;
    const triggeredZeroDamageT9 =
      !triggeredNoDamageT10 &&
      ownPolicy === 'dumb' &&
      validFinalTide &&
      ownFinalTide >= 10 &&
      sawAnyTideUpTo9 &&
      !hasAnyDamageThroughT9;

    if (triggeredNoDamageT10) {
      safeAppendArray(alarms, {
        code: 'dumb_no_damage_past_t10',
        notify: '@tide-sys',
        message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档（瞄最近/不换档/选首卡）无伤通过第 10 潮（T1–T10 掉血 0，最终抵达 T${formatSafeValue(ownFinalTide)} ${formatSafeValue(ownOutcome)}，终局耐久 ${hpSummary}），请 @tide-sys 核查难度退化！`,
      });
    }

    // Alarm 2 (C4-1): Dumb tier reaches Tide 10+ with zero HP lost across T1..T9 (when T10 broke the streak)
    else if (triggeredZeroDamageT9) {
      safeAppendArray(alarms, {
        code: 'dumb_zero_damage_t1_t9',
        notify: '@tide-sys',
        message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档 T1–T9 连续 9 潮 0 掉血（仅到 T10 才开始承压，最终 T${formatSafeValue(ownFinalTide)} ${formatSafeValue(ownOutcome)}），请 @tide-sys 核查前中盘压迫感空心！`,
      });
    }

    // Alarm 3 (C4-1 / R26-4.1 / R62-10): Dumb tier reaches Tide 10+ with trivial <= 5% maxHp total loss across T1..T9
    if (
      ownPolicy === 'dumb' &&
      validFinalTide &&
      ownFinalTide >= 10 &&
      sawAnyTideUpTo9 &&
      !triggeredNoDamageT10 &&
      !triggeredZeroDamageT9 &&
      hasAnyDamageThroughT9 &&
      Number.isFinite(hpLostThroughTide9) &&
      roundedLossThroughT9 !== null &&
      roundedLossThroughT9 <= Math.round(maxHpRef * 0.05)
    ) {
      safeAppendArray(alarms, {
        code: 'dumb_low_pressure_t1_t9',
        notify: '@tide-sys',
        message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档抵达第 10 潮前 T1–T9 累计仅掉血 ${formatLossDisplay(roundedLossThroughT9, hpLostThroughTide9)}（<= 5% 最大耐久 ${maxHpRef}，最终 T${formatSafeValue(ownFinalTide)} ${formatSafeValue(ownOutcome)}），请 @tide-sys 核查前中盘压迫不足！`,
      });
    }

    // Alarm 4 (C4-1 / R62-10): Dumb tier clears Tide 10 with trivial <= 10% maxHp total loss across T1..T10
    if (
      ownPolicy === 'dumb' &&
      clearedTide10 &&
      sawAnyTideUpTo10 &&
      !triggeredNoDamageT10 &&
      hasAnyDamageThroughT10 &&
      Number.isFinite(hpLostThroughTide10) &&
      roundedLossThroughT10 !== null &&
      roundedLossThroughT10 <= Math.round(maxHpRef * 0.1)
    ) {
      safeAppendArray(alarms, {
        code: 'dumb_low_pressure_t1_t10',
        notify: '@tide-sys',
        message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档过第 10 潮时 T1–T10 累计仅掉血 ${formatLossDisplay(roundedLossThroughT10, hpLostThroughTide10)}（<= 10% 最大耐久 ${maxHpRef}，最终 T${formatSafeValue(ownFinalTide)} ${formatSafeValue(ownOutcome)}），请 @tide-sys 核查中盘压迫不足！`,
      });
    }
  }

  // Alarm 5 (R26-4.1): Dumb tier clears T15 Boss (reaches T16+) without throttle control or smart drafting
  if (ownPolicy === 'dumb' && validFinalTide && ownFinalTide >= 16 && ownOutcome !== 'victory') {
    safeAppendArray(alarms, {
      code: 'dumb_cleared_t15',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档（绝不换档/恒选首卡）连破 T5/T10/T15 Boss 抵达 T${formatSafeValue(ownFinalTide)}（过热 ${formatSafeValue(ownOverheatCount)} 次），请 @tide-sys 核查中后盘难度失衡！`,
    });
  }

  // Alarm 6 (C4-1): Dumb tier beats the entire 20-tide run without throttle control or smart drafting
  if (ownPolicy === 'dumb' && ownOutcome === 'victory') {
    safeAppendArray(alarms, {
      code: 'dumb_cleared_t20',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 笨档（绝不换档/恒选首卡）直接通关第 20 潮（终局耐久 ${hpSummary}，过热 ${formatSafeValue(ownOverheatCount)} 次），请 @tide-sys 核查全流程难度失衡！`,
    });
  }

  // Alarm 5: Tactical tier dies before Tide 8 (T1..T7)
  if (
    ownPolicy === 'tactical' &&
    ownOutcome === 'defeat' &&
    validFinalTide &&
    ownFinalTide < 8
  ) {
    safeAppendArray(alarms, {
      code: 'tactical_died_before_t8',
      notify: '@tide-sys',
      message: `[DIFFICULTY ALARM] ${formatSafeValue(ownTurretId)} (seed=${seedLabel}) 会玩档（红线控温/按炮挑卡）在第 8 潮以前阵亡（T${formatSafeValue(ownFinalTide)} 阵亡，tick=${formatSafeValue(ownFinalTick)}，kills=${formatSafeValue(ownKills)}），请 @tide-sys 核查前期难度过高！`,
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

const MAX_VERIFIED_UPGRADE_LIST_LENGTH = 4096;
const COLD_BORE_CHAMBER_UPGRADE_ID = 'chassis-cold-bore-chamber';

function readOwnDataField(
  obj: unknown,
  key: string,
): { readonly present: boolean; readonly value: unknown } {
  if (!isPlainObject(obj)) {
    return { present: false, value: undefined };
  }
  try {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (desc === undefined || !Object.prototype.hasOwnProperty.call(desc, 'value')) {
      return { present: false, value: undefined };
    }
    return { present: true, value: desc.value };
  } catch {
    return { present: false, value: undefined };
  }
}

function readVerifiedOwnNonEmptyStringArray(value: unknown): readonly string[] | null {
  if (!isSafePlainArray(value) || !isPlainArraySafe(value)) {
    return null;
  }
  const len = safeArrayLength(value);
  if (len === null || len > MAX_VERIFIED_UPGRADE_LIST_LENGTH) {
    return null;
  }
  const ownIndexCount = countOwnArrayIndexKeys(value, len);
  if (ownIndexCount === null || ownIndexCount !== len) {
    return null;
  }
  const out: string[] = [];
  for (let i = 0; i < len; i += 1) {
    let desc: PropertyDescriptor | undefined;
    try {
      desc = Object.getOwnPropertyDescriptor(value, i);
    } catch {
      return null;
    }
    if (desc === undefined || !Object.prototype.hasOwnProperty.call(desc, 'value')) {
      return null;
    }
    const item: unknown = desc.value;
    if (typeof item !== 'string' || item.trim().length === 0 || item !== item.trim()) {
      return null;
    }
    safeAppendArray(out, item);
  }
  return out;
}

/**
 * [R119-2] Safely verifies upgrade ownership on `gameplay.appliedUpgrades` using strict
 * own-data-property, plain-dense-array, and `[...preAppliedUpgrades, ...upgradesPicked]`
 * sequence-parity checks so Proxies (0 traps), prototype pollution, sparse arrays,
 * non-plain Array subclasses, accessor getters, and forged lists fail closed.
 */
function hasVerifiedAppliedUpgrade(
  gameplay: unknown,
  upgradeId: string,
  envStartTide: unknown,
): boolean {
  const appliedField = readOwnDataField(gameplay, 'appliedUpgrades');
  if (!appliedField.present) {
    return false;
  }
  const applied = readVerifiedOwnNonEmptyStringArray(appliedField.value);
  if (applied === null || applied.length === 0) {
    return false;
  }
  let foundInApplied = false;
  for (let i = 0; i < applied.length; i += 1) {
    if (applied[i] === upgradeId) {
      foundInApplied = true;
      break;
    }
  }
  if (!foundInApplied) {
    return false;
  }

  const preAppliedField = readOwnDataField(gameplay, 'preAppliedUpgrades');
  if (!preAppliedField.present) {
    return false;
  }
  const preApplied = readVerifiedOwnNonEmptyStringArray(preAppliedField.value);
  if (preApplied === null) {
    return false;
  }
  const startTideField = readOwnDataField(gameplay, 'startTide');
  const requestedStartTideField = readOwnDataField(gameplay, 'requestedStartTide');
  if (!startTideField.present || !requestedStartTideField.present) {
    return false;
  }
  const startTideVal = startTideField.value;
  const validStartTide =
    startTideVal === null ||
    (typeof startTideVal === 'number' &&
      Number.isInteger(startTideVal) &&
      startTideVal >= 2 &&
      startTideVal <= 20);
  if (
    !validStartTide ||
    requestedStartTideField.value !== startTideVal ||
    envStartTide !== startTideVal
  ) {
    return false;
  }
  if (startTideVal === null && preApplied.length > 0) {
    return false;
  }

  const picksField = readOwnDataField(gameplay, 'upgradesPicked');
  if (!picksField.present) {
    return false;
  }
  const rawPicks = picksField.value;
  if (!isSafePlainArray(rawPicks) || !isPlainArraySafe(rawPicks)) {
    return false;
  }
  const picksLen = safeArrayLength(rawPicks);
  if (picksLen === null || picksLen > MAX_VERIFIED_UPGRADE_LIST_LENGTH) {
    return false;
  }
  const picksOwnIndexCount = countOwnArrayIndexKeys(rawPicks, picksLen);
  if (picksOwnIndexCount === null || picksOwnIndexCount !== picksLen) {
    return false;
  }
  const picksCountField = readOwnDataField(gameplay, 'upgradesPickedCount');
  if (!picksCountField.present || picksCountField.value !== picksLen) {
    return false;
  }
  if (preApplied.length + picksLen !== applied.length) {
    return false;
  }
  for (let i = 0; i < preApplied.length; i += 1) {
    if (applied[i] !== preApplied[i]) {
      return false;
    }
  }
  for (let i = 0; i < picksLen; i += 1) {
    let pickDesc: PropertyDescriptor | undefined;
    try {
      pickDesc = Object.getOwnPropertyDescriptor(rawPicks, i);
    } catch {
      return false;
    }
    if (pickDesc === undefined || !Object.prototype.hasOwnProperty.call(pickDesc, 'value')) {
      return false;
    }
    const pickEntry = pickDesc.value;
    if (!isPlainSubRecord(pickEntry)) {
      return false;
    }
    const cardIdField = readOwnDataField(pickEntry, 'cardId');
    if (
      !cardIdField.present ||
      typeof cardIdField.value !== 'string' ||
      cardIdField.value !== applied[preApplied.length + i]
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Cross-policy sanity gate (C4-1 / R26-3.3 / R26-4.1 / R119-2): validates pair provenance parity
 * (policy roles, normal mode, turret, seed, hitstop, card pool, gameTreeHash), flags bot
 * regressions where `tactical` underperforms `dumb`, starves in Tier 0 (> 65%, or > 75% for
 * active Cold-Bore Chamber #07 victories), or overheats.
 */
export function evaluatePolicyPairGate(
  dumbReport: PlaytestRunReport,
  tacticalReport: PlaytestRunReport,
): PolicyPairGateEvaluation {
  const invalidDumb = describeInvalidReportSections(dumbReport, 'dumbReport');
  const invalidTact = describeInvalidReportSections(tacticalReport, 'tacticalReport');
  if (invalidDumb !== null || invalidTact !== null) {
    const invalidIssues: string[] = [];
    if (invalidDumb !== null) safeAppendArray(invalidIssues, invalidDumb);
    if (invalidTact !== null) safeAppendArray(invalidIssues, invalidTact);
    return {
      passed: false,
      alarms: [
        {
          code: 'pair_provenance_mismatch',
          notify: '@tide-qa',
          message: `[BOT GATE ALARM] Incomparable policy pair — provenance mismatch: ${invalidIssues.join(', ')}`,
        },
      ],
      tacticalTier0Ratio: 0,
    };
  }
  const alarms: PolicyPairGateAlarm[] = [];
  const d = dumbReport.gameplay;
  const t = tacticalReport.gameplay;

  // [R52-4 / R61-6] Enforce full per-run provenance including perfByTide sum parity on both pair runs.
  const provenanceIssues: string[] = [];
  safeAppendAll(provenanceIssues, validateRunProvenance(dumbReport, 'dumbReport'));
  safeAppendAll(provenanceIssues, validateRunProvenance(tacticalReport, 'tacticalReport'));
  if (dumbReport.mode !== 'normal' || tacticalReport.mode !== 'normal') {
    safeAppendArray(provenanceIssues, `mode=(${formatSafeValue(dumbReport.mode)}, ${formatSafeValue(tacticalReport.mode)})`);
  }
  const dumbEnv = dumbReport.environment;
  const tactEnv = tacticalReport.environment;
  const dumbEnvPolicy = readOwnField(dumbEnv, 'policy');
  const tactEnvPolicy = readOwnField(tactEnv, 'policy');
  if (d.policy !== 'dumb' || dumbReport.policy !== 'dumb' || dumbEnvPolicy !== 'dumb') {
    safeAppendArray(provenanceIssues, `dumbReport.policy=${formatSafeValue(d.policy)}/${formatSafeValue(dumbReport.policy)}/${formatSafeValue(dumbEnvPolicy)}`);
  }
  if (
    t.policy !== 'tactical' ||
    tacticalReport.policy !== 'tactical' ||
    tactEnvPolicy !== 'tactical'
  ) {
    safeAppendArray(provenanceIssues, `tacticalReport.policy=${formatSafeValue(t.policy)}/${formatSafeValue(tacticalReport.policy)}/${formatSafeValue(tactEnvPolicy)}`);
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
    safeAppendArray(provenanceIssues, `dumb.combatFrames=${formatSafeValue(d.combatFrames)} (must be integer > 0)`);
  }
  if (!isValidNonNegativeInt(t.combatFrames) || t.combatFrames <= 0) {
    safeAppendArray(provenanceIssues, `tactical.combatFrames=${formatSafeValue(t.combatFrames)} (must be integer > 0)`);
  }
  if (!isValidNonNegativeInt(d.finalTide) || d.finalTide < 1 || !isValidNonNegativeInt(t.finalTide) || t.finalTide < 1) {
    safeAppendArray(provenanceIssues, `finalTide=(${formatSafeValue(d.finalTide)}, ${formatSafeValue(t.finalTide)}) (must be integers >= 1)`);
  }
  if (!isValidNonNegativeInt(d.kills) || !isValidNonNegativeInt(t.kills)) {
    safeAppendArray(provenanceIssues, `kills=(${formatSafeValue(d.kills)}, ${formatSafeValue(t.kills)}) (must be non-negative ints)`);
  }
  if (d.outcome === 'victory' && !hasValidVictoryHp(d)) {
    safeAppendArray(provenanceIssues, `dumbReport.victoryHp=(${formatSafeValue(d.finalHp)}/${formatSafeValue(d.maxHp)})`);
  }
  if (t.outcome === 'victory' && !hasValidVictoryHp(t)) {
    safeAppendArray(provenanceIssues, `tacticalReport.victoryHp=(${formatSafeValue(t.finalHp)}/${formatSafeValue(t.maxHp)})`);
  }
  const dumbTurretId = readOwnExactNonBlankString(d, 'turretId');
  const tactTurretId = readOwnExactNonBlankString(t, 'turretId');
  if (dumbTurretId === null || tactTurretId === null || dumbTurretId !== tactTurretId) {
    safeAppendArray(provenanceIssues, `turret=(${formatSafeValue(readOwnField(d, 'turretId'))}, ${formatSafeValue(readOwnField(t, 'turretId'))})`);
  }
  if (d.seed !== t.seed || d.requestedSeed !== t.requestedSeed) {
    safeAppendArray(provenanceIssues, `seed=(${formatSafeValue(d.seed)}/${formatSafeValue(d.requestedSeed)}, ${formatSafeValue(t.seed)}/${formatSafeValue(t.requestedSeed)})`);
  }
  if (dumbReport.noHitstop !== tacticalReport.noHitstop) {
    safeAppendArray(provenanceIssues, `noHitstop=(${formatSafeValue(dumbReport.noHitstop)}, ${formatSafeValue(tacticalReport.noHitstop)})`);
  }
  const dumbReportedStart = d.startTide ?? null;
  const tactReportedStart = t.startTide ?? null;
  const dumbRequestedStart = d.requestedStartTide ?? null;
  const tactRequestedStart = t.requestedStartTide ?? null;
  const dumbEnvStartTideValid = isValidOwnStartTide(dumbEnv, 'startTide');
  const tactEnvStartTideValid = isValidOwnStartTide(tactEnv, 'startTide');
  const dumbEnvStartTide = readOwnField(dumbEnv, 'startTide');
  const tactEnvStartTide = readOwnField(tactEnv, 'startTide');
  if (
    !dumbEnvStartTideValid ||
    !tactEnvStartTideValid ||
    dumbReportedStart !== tactReportedStart ||
    dumbRequestedStart !== tactRequestedStart ||
    dumbEnvStartTide !== tactEnvStartTide
  ) {
    safeAppendArray(provenanceIssues, `startTide=(${formatSafeValue(dumbReportedStart)}/${formatSafeValue(dumbRequestedStart)}/${formatSafeValue(dumbEnvStartTide)}, ${formatSafeValue(tactReportedStart)}/${formatSafeValue(tactRequestedStart)}/${formatSafeValue(tactEnvStartTide)})`);
  }
  const dumbSimTurretId = readOwnExactNonBlankString(d, 'simTurretId');
  const tactSimTurretId = readOwnExactNonBlankString(t, 'simTurretId');
  if (dumbSimTurretId === null || tactSimTurretId === null || dumbSimTurretId !== tactSimTurretId) {
    safeAppendArray(provenanceIssues, `simTurretId=(${formatSafeValue(readOwnField(d, 'simTurretId') ?? null)}, ${formatSafeValue(readOwnField(t, 'simTurretId') ?? null)})`);
  }
  if (dumbReport.ticksPerFrame !== tacticalReport.ticksPerFrame) {
    safeAppendArray(provenanceIssues, `ticksPerFrame=(${formatSafeValue(dumbReport.ticksPerFrame)}, ${formatSafeValue(tacticalReport.ticksPerFrame)})`);
  }
  const dumbUnlockAllCards = readOwnField(dumbEnv, 'unlockAllCards');
  const tactUnlockAllCards = readOwnField(tactEnv, 'unlockAllCards');
  const dumbHasUnlockedCount = hasOwnField(d, 'unlockedCardCount');
  const tactHasUnlockedCount = hasOwnField(t, 'unlockedCardCount');
  const dumbUnlockedCount = readOwnField(d, 'unlockedCardCount');
  const tactUnlockedCount = readOwnField(t, 'unlockedCardCount');
  if (
    typeof dumbUnlockAllCards !== 'boolean' ||
    typeof tactUnlockAllCards !== 'boolean' ||
    dumbUnlockAllCards !== tactUnlockAllCards ||
    !dumbHasUnlockedCount ||
    !tactHasUnlockedCount ||
    !isValidUnlockedCount(dumbUnlockedCount) ||
    !isValidUnlockedCount(tactUnlockedCount) ||
    dumbUnlockedCount !== tactUnlockedCount
  ) {
    safeAppendArray(provenanceIssues, `cardPool=(${formatSafeValue(dumbUnlockAllCards)}/${dumbHasUnlockedCount ? formatSafeValue(dumbUnlockedCount) : '<missing>'}, ${formatSafeValue(tactUnlockAllCards)}/${tactHasUnlockedCount ? formatSafeValue(tactUnlockedCount) : '<missing>'})`);
  }
  const dumbGameTreeHash = readOwnField(dumbEnv, 'gameTreeHash');
  const tactGameTreeHash = readOwnField(tactEnv, 'gameTreeHash');
  if (dumbGameTreeHash !== tactGameTreeHash) {
    safeAppendArray(provenanceIssues, `gameTreeHash=(${formatSafeValue(dumbGameTreeHash)}, ${formatSafeValue(tactGameTreeHash)})`);
  }
  const dumbGameDirty = readOwnField(dumbEnv, 'gameDirty');
  const tactGameDirty = readOwnField(tactEnv, 'gameDirty');
  if (dumbGameDirty !== false || tactGameDirty !== false) {
    safeAppendArray(provenanceIssues, `gameDirty=(${formatSafeValue(dumbGameDirty)}, ${formatSafeValue(tactGameDirty)})`);
  }
  const dumbQaTreeHash = readOwnField(dumbEnv, 'qaHarnessTreeHash');
  const tactQaTreeHash = readOwnField(tactEnv, 'qaHarnessTreeHash');
  if (dumbQaTreeHash !== tactQaTreeHash) {
    safeAppendArray(provenanceIssues, `qaHarnessTreeHash=(${formatSafeValue(dumbQaTreeHash)}, ${formatSafeValue(tactQaTreeHash)})`);
  }
  const dumbQaDirty = readOwnField(dumbEnv, 'qaHarnessDirty');
  const tactQaDirty = readOwnField(tactEnv, 'qaHarnessDirty');
  if (dumbQaDirty !== false || tactQaDirty !== false) {
    safeAppendArray(provenanceIssues, `qaHarnessDirty=(${formatSafeValue(dumbQaDirty)}, ${formatSafeValue(tactQaDirty)})`);
  }
  const dumbPhaserMode = readOwnField(dumbEnv, 'phaserMode');
  const tactPhaserMode = readOwnField(tactEnv, 'phaserMode');
  if (
    !isValidPhaserBuildMode(dumbPhaserMode) ||
    !isValidPhaserBuildMode(tactPhaserMode) ||
    dumbPhaserMode !== tactPhaserMode
  ) {
    safeAppendArray(provenanceIssues, `phaserMode=(${formatSafeValue(dumbPhaserMode)}, ${formatSafeValue(tactPhaserMode)})`);
  }
  // [R92-4 Part 2] Enforce environment.phaserSlimHash parity across policy pair when present
  const dumbSlimHash = readOwnPhaserSlimHash(dumbEnv);
  const tactSlimHash = readOwnPhaserSlimHash(tactEnv);
  if (
    dumbSlimHash.valid &&
    tactSlimHash.valid &&
    (dumbSlimHash.present !== tactSlimHash.present || dumbSlimHash.value !== tactSlimHash.value)
  ) {
    safeAppendArray(provenanceIssues, `phaserSlimHash=(${dumbSlimHash.present ? formatSafeValue(dumbSlimHash.value) : '<missing>'}, ${tactSlimHash.present ? formatSafeValue(tactSlimHash.value) : '<missing>'})`);
  }
  const expectedDumbVersion = EXPECTED_DUMB_POLICY_VERSION;
  const expectedTactVersion = EXPECTED_TACTICAL_POLICY_VERSION;
  const dumbPolicyVersion = readOwnField(dumbEnv, 'policyVersion');
  const tactPolicyVersion = readOwnField(tactEnv, 'policyVersion');
  if (dumbPolicyVersion !== expectedDumbVersion || tactPolicyVersion !== expectedTactVersion) {
    safeAppendArray(provenanceIssues, `policyVersion=(${formatSafeValue(dumbPolicyVersion)}, ${formatSafeValue(tactPolicyVersion)})`);
  }
  if (d.warmupFrames !== t.warmupFrames) {
    safeAppendArray(provenanceIssues, `warmupFrames=(${formatSafeValue(d.warmupFrames)}, ${formatSafeValue(t.warmupFrames)})`);
  }
  const dumbViewport = readOwnField(dumbEnv, 'viewport');
  const tactViewport = readOwnField(tactEnv, 'viewport');
  const dumbViewportMobile = readOwnViewportMobile(dumbViewport);
  const tactViewportMobile = readOwnViewportMobile(tactViewport);
  if (
    hasValidViewportBacking(dumbViewport) &&
    hasValidViewportBacking(tactViewport) &&
    dumbViewportMobile.valid &&
    tactViewportMobile.valid &&
    (readOwnField(dumbViewport, 'width') !== readOwnField(tactViewport, 'width') ||
      readOwnField(dumbViewport, 'height') !== readOwnField(tactViewport, 'height') ||
      readOwnField(dumbViewport, 'dpr') !== readOwnField(tactViewport, 'dpr') ||
      dumbViewportMobile.value !== tactViewportMobile.value ||
      readOwnField(dumbViewport, 'backingWidth') !== readOwnField(tactViewport, 'backingWidth') ||
      readOwnField(dumbViewport, 'backingHeight') !== readOwnField(tactViewport, 'backingHeight') ||
      readOwnField(dumbViewport, 'textResolution') !== readOwnField(tactViewport, 'textResolution'))
  ) {
    safeAppendArray(provenanceIssues, `viewport=(${formatSafeValue(readOwnField(dumbViewport, 'width'))}x${formatSafeValue(readOwnField(dumbViewport, 'height'))}@${formatSafeValue(readOwnField(dumbViewport, 'dpr'))}x[mobile=${String(dumbViewportMobile.value)},${formatSafeValue(readOwnField(dumbViewport, 'backingWidth'))}x${formatSafeValue(readOwnField(dumbViewport, 'backingHeight'))}@t${formatSafeValue(readOwnField(dumbViewport, 'textResolution'))}], ${formatSafeValue(readOwnField(tactViewport, 'width'))}x${formatSafeValue(readOwnField(tactViewport, 'height'))}@${formatSafeValue(readOwnField(tactViewport, 'dpr'))}x[mobile=${String(tactViewportMobile.value)},${formatSafeValue(readOwnField(tactViewport, 'backingWidth'))}x${formatSafeValue(readOwnField(tactViewport, 'backingHeight'))}@t${formatSafeValue(readOwnField(tactViewport, 'textResolution'))}])`);
  }
  // [R87-4] Enforce environment.reducedMotion parity across policy pair
  const dumbReducedMotion = readOwnReducedMotion(dumbEnv);
  const tactReducedMotion = readOwnReducedMotion(tactEnv);
  if (
    dumbReducedMotion.valid &&
    tactReducedMotion.valid &&
    (dumbReducedMotion.present !== tactReducedMotion.present ||
      dumbReducedMotion.value !== tactReducedMotion.value)
  ) {
    safeAppendArray(provenanceIssues, `reducedMotion=(${dumbReducedMotion.present ? String(dumbReducedMotion.value) : '<missing>'}, ${tactReducedMotion.present ? String(tactReducedMotion.value) : '<missing>'})`);
  }
  // [R88-1] Enforce environment.mobileUserAgent parity across policy pair
  if (dumbViewportMobile.valid && tactViewportMobile.valid) {
    const dumbMobileUa = readOwnMobileUserAgent(dumbEnv, dumbViewportMobile.value);
    const tactMobileUa = readOwnMobileUserAgent(tactEnv, tactViewportMobile.value);
    if (
      dumbMobileUa.valid &&
      tactMobileUa.valid &&
      (dumbMobileUa.present !== tactMobileUa.present ||
        dumbMobileUa.value !== tactMobileUa.value)
    ) {
      safeAppendArray(provenanceIssues, `mobileUserAgent=(${dumbMobileUa.present ? formatSafeValue(dumbMobileUa.value) : '<missing>'}, ${tactMobileUa.present ? formatSafeValue(tactMobileUa.value) : '<missing>'})`);
    }
  }
  const dumbPace = readOwnField(dumbEnv, 'pace');
  const tactPace = readOwnField(tactEnv, 'pace');
  if (
    !isValidChromeFramePace(dumbPace) ||
    !isValidChromeFramePace(tactPace) ||
    dumbPace !== tactPace
  ) {
    safeAppendArray(provenanceIssues, `pace=(${formatSafeValue(dumbPace)}, ${formatSafeValue(tactPace)})`);
  }
  const dumbRendererType = readOwnField(dumbEnv, 'rendererType');
  const tactRendererType = readOwnField(tactEnv, 'rendererType');
  if (dumbRendererType !== tactRendererType) {
    safeAppendArray(provenanceIssues, `rendererType=(${formatSafeValue(dumbRendererType)}, ${formatSafeValue(tactRendererType)})`);
  }
  const dumbCoi = readOwnField(dumbEnv, 'crossOriginIsolated');
  const tactCoi = readOwnField(tactEnv, 'crossOriginIsolated');
  if (dumbCoi !== tactCoi) {
    safeAppendArray(provenanceIssues, `crossOriginIsolated=(${formatSafeValue(dumbCoi)}, ${formatSafeValue(tactCoi)})`);
  }
  const dumbTimerRes = readOwnField(dumbEnv, 'timerResolutionMs');
  const tactTimerRes = readOwnField(tactEnv, 'timerResolutionMs');
  if (isValidTimerResolutionMs(dumbCoi, dumbTimerRes) && isValidTimerResolutionMs(tactCoi, tactTimerRes)) {
    const minTimer = Math.min(dumbTimerRes, tactTimerRes);
    const maxTimer = Math.max(dumbTimerRes, tactTimerRes);
    if (minTimer > 0 && maxTimer / minTimer > 2.0 + 1e-9) {
      safeAppendArray(provenanceIssues, `timerResolutionMsRatio=(${dumbTimerRes}ms vs ${tactTimerRes}ms, ${roundMetric(maxTimer / minTimer, 2)}x > 2.0x)`);
    }
  }
  const dumbChromeVersion = readOwnField(dumbEnv, 'chromeVersion');
  const tactChromeVersion = readOwnField(tactEnv, 'chromeVersion');
  if (dumbChromeVersion !== tactChromeVersion) {
    safeAppendArray(provenanceIssues, `chromeVersion=(${formatSafeValue(dumbChromeVersion)}, ${formatSafeValue(tactChromeVersion)})`);
  }
  const dumbWebglVendorValid = isValidOwnNullableNonBlankString(dumbEnv, 'webglVendor');
  const tactWebglVendorValid = isValidOwnNullableNonBlankString(tactEnv, 'webglVendor');
  const dumbWebglVendor = readOwnField(dumbEnv, 'webglVendor');
  const tactWebglVendor = readOwnField(tactEnv, 'webglVendor');
  if (!dumbWebglVendorValid || !tactWebglVendorValid || dumbWebglVendor !== tactWebglVendor) {
    safeAppendArray(provenanceIssues, `webglVendor=(${formatSafeValue(dumbWebglVendor)}, ${formatSafeValue(tactWebglVendor)})`);
  }
  const dumbWebglRendererValid = isValidOwnNullableNonBlankString(dumbEnv, 'webglRenderer');
  const tactWebglRendererValid = isValidOwnNullableNonBlankString(tactEnv, 'webglRenderer');
  const dumbWebglRenderer = readOwnField(dumbEnv, 'webglRenderer');
  const tactWebglRenderer = readOwnField(tactEnv, 'webglRenderer');
  if (
    !dumbWebglRendererValid ||
    !tactWebglRendererValid ||
    dumbWebglRenderer !== tactWebglRenderer
  ) {
    safeAppendArray(provenanceIssues, `webglRenderer=(${formatSafeValue(dumbWebglRenderer)}, ${formatSafeValue(tactWebglRenderer)})`);
  }
  const dumbNodeVersion = readOwnField(dumbEnv, 'nodeVersion');
  const tactNodeVersion = readOwnField(tactEnv, 'nodeVersion');
  if (dumbNodeVersion !== tactNodeVersion) {
    safeAppendArray(provenanceIssues, `nodeVersion=(${formatSafeValue(dumbNodeVersion)}, ${formatSafeValue(tactNodeVersion)})`);
  }
  const dumbPreApplied = normalizeComparableStringList(
    readOwnField(d, 'preAppliedUpgrades') as readonly string[] | null | undefined,
  );
  const tactPreApplied = normalizeComparableStringList(
    readOwnField(t, 'preAppliedUpgrades') as readonly string[] | null | undefined,
  );
  if (dumbPreApplied !== tactPreApplied) {
    safeAppendArray(provenanceIssues, `preAppliedUpgrades=(${dumbPreApplied}, ${tactPreApplied})`);
  }
  const dumbPlatform = readOwnField(dumbEnv, 'platform');
  const tactPlatform = readOwnField(tactEnv, 'platform');
  if (dumbPlatform !== tactPlatform) {
    safeAppendArray(provenanceIssues, `platform=(${formatSafeValue(dumbPlatform)}, ${formatSafeValue(tactPlatform)})`);
  }
  const rawDumbFlags = readOwnField(dumbEnv, 'chromeFlags');
  const rawTactFlags = readOwnField(tactEnv, 'chromeFlags');
  const dumbFlagsNorm = normalizeComparableChromeFlags(
    rawDumbFlags as readonly string[] | null | undefined,
  );
  const tactFlagsNorm = normalizeComparableChromeFlags(
    rawTactFlags as readonly string[] | null | undefined,
  );
  if (dumbFlagsNorm !== tactFlagsNorm) {
    safeAppendArray(provenanceIssues, `chromeFlags=(${dumbFlagsNorm}, ${tactFlagsNorm})`);
  }
  const dumbGitDirty = readOwnField(dumbEnv, 'gitDirty');
  const tactGitDirty = readOwnField(tactEnv, 'gitDirty');
  if (dumbGitDirty !== tactGitDirty) {
    safeAppendArray(provenanceIssues, `gitDirty=(${formatSafeValue(dumbGitDirty)}, ${formatSafeValue(tactGitDirty)})`);
  }
  const dumbScreensEnabled = readOwnField(dumbEnv, 'screenshotsEnabled');
  const tactScreensEnabled = readOwnField(tactEnv, 'screenshotsEnabled');
  if (dumbScreensEnabled !== tactScreensEnabled) {
    safeAppendArray(provenanceIssues, `screenshotsEnabled=(${formatSafeValue(dumbScreensEnabled)}, ${formatSafeValue(tactScreensEnabled)})`);
  }
  if (provenanceIssues.length > 0) {
    safeAppendArray(alarms, {
      code: 'pair_provenance_mismatch',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] Incomparable policy pair — provenance mismatch: ${provenanceIssues.join(', ')}`,
    });
  }

  const combatFrames = tier0Denom;

  const dumbWon = d.outcome === 'victory';
  const tacticalWon = t.outcome === 'victory';
  const validPairKills =
    typeof t.kills === 'number' &&
    Number.isFinite(t.kills) &&
    typeof d.kills === 'number' &&
    Number.isFinite(d.kills);
  const validPairOverheats =
    typeof t.overheatCount === 'number' &&
    Number.isFinite(t.overheatCount) &&
    typeof d.overheatCount === 'number' &&
    Number.isFinite(d.overheatCount);
  const validPairFinalTide =
    typeof t.finalTide === 'number' &&
    Number.isFinite(t.finalTide) &&
    typeof d.finalTide === 'number' &&
    Number.isFinite(d.finalTide);
  const tiedJumpStartTide =
    dumbReportedStart !== null &&
    dumbReportedStart === tactReportedStart &&
    d.finalTide === dumbReportedStart &&
    t.finalTide === tactReportedStart;
  const tacticalBeatDumbOnTiedLoss = tiedJumpStartTide && validPairKills && t.kills > d.kills;
  const validDoubleVictoryHp = hasValidVictoryHp(d) && hasValidVictoryHp(t);
  const tHpRatio = hasValidVictoryHp(t) ? t.finalHp! / t.maxHp! : 0;
  const dHpRatio = hasValidVictoryHp(d) ? d.finalHp! / d.maxHp! : 0;
  const tacticalBeatDumbOnDoubleVictory =
    validDoubleVictoryHp &&
    (tHpRatio > dHpRatio + 1e-9 ||
      (Math.abs(tHpRatio - dHpRatio) <= 1e-9 &&
        validPairOverheats &&
        (t.overheatCount < d.overheatCount ||
          (t.overheatCount === d.overheatCount && validPairKills && t.kills > d.kills))));
  if (
    (dumbWon && !tacticalWon) ||
    (dumbWon && tacticalWon && !tacticalBeatDumbOnDoubleVictory) ||
    (!dumbWon &&
      !tacticalWon &&
      validPairFinalTide &&
      (t.finalTide < d.finalTide || (t.finalTide === d.finalTide && !tacticalBeatDumbOnTiedLoss)))
  ) {
    const tHpLabel = `${formatSafeValue(t.finalHp ?? 'n/a')}/${formatSafeValue(t.maxHp ?? 'n/a')} (${(tHpRatio * 100).toFixed(1)}%)`;
    const dHpLabel = `${formatSafeValue(d.finalHp ?? 'n/a')}/${formatSafeValue(d.maxHp ?? 'n/a')} (${(dHpRatio * 100).toFixed(1)}%)`;
    safeAppendArray(alarms, {
      code: 'tactical_underperformed_dumb',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${formatSafeValue(t.turretId)} (seed=${formatSafeValue(t.seed ?? t.requestedSeed)}) tactical (${formatSafeValue(t.outcome)} T${formatSafeValue(t.finalTide)} hp=${tHpLabel} oh=${formatSafeValue(t.overheatCount)} kills=${formatSafeValue(t.kills)}) did not outperform dumb (${formatSafeValue(d.outcome)} T${formatSafeValue(d.finalTide)} hp=${dHpLabel} oh=${formatSafeValue(d.overheatCount)} kills=${formatSafeValue(d.kills)}) — check bot policy / drafting regressions!`,
    });
  }

  const validTRedlineRatio =
    typeof t.redlineFrameRatio === 'number' && Number.isFinite(t.redlineFrameRatio);
  const effectiveRedlineRatio =
    validTRedlineRatio &&
    isValidNonNegativeInt(t.redlineFrames) &&
    tValidCombatFrames > 0 &&
    t.redlineFrames <= tValidCombatFrames
      ? Math.min(t.redlineFrameRatio, t.redlineFrames / tValidCombatFrames)
      : validTRedlineRatio
        ? t.redlineFrameRatio
        : Number.NaN;

  const ownTacticalOutcome = readOwnDataField(t, 'outcome');
  const tacticalOwnVictory = ownTacticalOutcome.present && ownTacticalOutcome.value === 'victory';
  const ownObservedThrottleChanges = readOwnDataField(t, 'observedThrottleChanges');
  const tacticalHasObservedThrottleChanges =
    ownObservedThrottleChanges.present &&
    isValidSafeNonNegativeInt(ownObservedThrottleChanges.value) &&
    ownObservedThrottleChanges.value > 0;
  const tacticalOwnsColdBore = hasVerifiedAppliedUpgrade(
    t,
    COLD_BORE_CHAMBER_UPGRADE_ID,
    tactEnvStartTide,
  );
  const redlineVictoryExemption =
    tacticalOwnVictory &&
    Number.isFinite(effectiveRedlineRatio) &&
    effectiveRedlineRatio >= 0.65 &&
    tacticalTier0Ratio <= 0.8;
  const coldBoreThresholdApplies =
    tacticalOwnsColdBore && tacticalOwnVictory && tacticalHasObservedThrottleChanges;
  const coldBoreVictoryExemption = coldBoreThresholdApplies && tacticalTier0Ratio <= 0.75;

  if (
    combatFrames > 0 &&
    tacticalTier0Ratio > 0.65 &&
    !redlineVictoryExemption &&
    !coldBoreVictoryExemption
  ) {
    const redlineLabel = Number.isFinite(effectiveRedlineRatio)
      ? `${(effectiveRedlineRatio * 100).toFixed(1)}%`
      : 'n/a';
    const thresholdNote = coldBoreThresholdApplies ? '> 75%, Cold-Bore #07' : '> 65%';
    const detailNote =
      tacticalOwnsColdBore && !coldBoreThresholdApplies
        ? `redline ${redlineLabel}, Cold-Bore #07${!tacticalOwnVictory ? ' defeat' : ', observedThrottleChanges=0'}`
        : `redline ${redlineLabel}`;
    const upshiftHint = tacticalOwnsColdBore
      ? 'check Cold-Bore / Redline upshift logic!'
      : 'check Redline upshift logic!';
    safeAppendArray(alarms, {
      code: 'bot_tier0_starvation',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${formatSafeValue(t.turretId)} tactical spent ${(tacticalTier0Ratio * 100).toFixed(1)}% (${thresholdNote}) of combat frames starved in Tier 0 (${detailNote}) — ${upshiftHint}`,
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
      ? ` (${formatSafeValue(t.overheatedFrames)} overheated frames)`
      : '';
    safeAppendArray(alarms, {
      code: 'bot_tactical_overheated',
      notify: '@tide-qa',
      message: `[BOT GATE ALARM] ${formatSafeValue(t.turretId)} (seed=${formatSafeValue(t.seed ?? t.requestedSeed)}) tactical suffered ${formatSafeValue(t.overheatCount)} overheat(s)${overheatFramesNote} — check throttle ceiling / downshift holdFire logic!`,
    });
  }

  return {
    passed: alarms.length === 0,
    alarms,
    tacticalTier0Ratio,
  };
}

export interface PlaytestDocHonestyResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly cardPoolRatio: { readonly active: number; readonly total: number } | null;
  readonly linkedPngs: readonly string[];
  readonly maxCitedSpreadPct: number | null;
}

export interface PlaytestDocHonestyOptions {
  readonly requireFullExpansionRoster?: boolean;
  readonly exactCardTotal?: number;
  readonly docDir?: string;
  readonly expectedMainCommit?: string;
  readonly enforceMethodologyConsistency?: boolean;
  readonly checkScreenshots?: boolean;
}

const PNG_MAGIC_AND_IHDR_HEADER = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
] as const;

// Escaped legacy names so production source never embeds deprecated terminology verbatim.
const FORBIDDEN_LEGACY_NAMES: readonly string[] = [
  '\u7206\u70ed\u6f5c\u86db',
  '\u6f5c\u86db',
  '\u88c2\u6838\u70ec\u5de2\u6bcd\u866b',
  '\u88c2\u6838\u00b7\u70ec\u5de2\u6bcd\u866b',
  '\u70ec\u5de2\u6bcd\u866b',
  '\u78d0\u7532\u7194\u6e23\u76fe\u536b',
  '\u78d0\u7532\u00b7\u7194\u6e23\u76fe\u536b',
  '\u7194\u6e23\u76fe\u536b',
  '\u4f59\u70ec\u8fdc\u5410',
];

function readRegularFileBytesSafe(filePath: string): {
  readonly bytes: Uint8Array | null;
  readonly reason: string | null;
} {
  try {
    const st = statSync(filePath);
    if (st.isDirectory()) {
      return { bytes: null, reason: 'target is a directory (not a regular file)' };
    }
    return { bytes: readFileSync(filePath), reason: null };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : formatSafeValue(err);
    return { bytes: null, reason: msg };
  }
}

function hasValidPngMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_MAGIC_AND_IHDR_HEADER.length) {
    return false;
  }
  for (let i = 0; i < PNG_MAGIC_AND_IHDR_HEADER.length; i += 1) {
    if (bytes[i] !== PNG_MAGIC_AND_IHDR_HEADER[i]) {
      return false;
    }
  }
  return true;
}

function stripInlineMarkdownFormatting(text: string): string {
  return text
    .replace(/`/g, '')
    .replace(/\*{1,3}/g, '')
    .replace(/(?<![A-Za-z0-9])_{1,3}(?=[A-Za-z0-9.+\-\u4e00-\u9fff])/g, '')
    .replace(/(?<=[A-Za-z0-9%\u4e00-\u9fff])_{1,3}(?![A-Za-z0-9])/g, '');
}

function relativeIfInsideDir(targetPath: string, dirPath: string): string | null {
  const normTarget = resolve(targetPath).replace(/\\/g, '/');
  const normDir = resolve(dirPath).replace(/\\/g, '/').replace(/\/+$/, '');
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  const cmpDir = process.platform === 'win32' ? normDir.toLowerCase() : normDir;
  const prefix = `${cmpDir}/`;
  if (!cmpTarget.startsWith(prefix)) {
    return null;
  }
  return normTarget.slice(normDir.length + 1);
}

function splitHonestyScopeUnits(markdown: string): string[] {
  const units: string[] = [];
  const blocks = markdown.split(/\r?\n\s*\r?\n/);
  const listStartPattern = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+/;
  const headingPattern = /^\s*#{1,6}\s+/;
  const bareQuoteSeparatorPattern = /^\s*(?:>\s*)+$/;
  const standaloneImagePattern = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;
  const isTableRow = (line: string): boolean => line.includes('|');

  for (let b = 0; b < blocks.length; b += 1) {
    const lines = blocks[b]!.split(/\r?\n/);
    let buf: string[] = [];
    const flush = (): void => {
      if (buf.length > 0) {
        units.push(buf.join('\n'));
        buf = [];
      }
    };
    for (let li = 0; li < lines.length; li += 1) {
      const line = lines[li]!;
      if (bareQuoteSeparatorPattern.test(line)) {
        flush();
      } else if (isTableRow(line) || headingPattern.test(line) || standaloneImagePattern.test(line)) {
        flush();
        units.push(line);
      } else if (listStartPattern.test(line)) {
        flush();
        buf.push(line);
      } else {
        buf.push(line);
      }
    }
    flush();
  }
  return units;
}

function extractAttachedParen(text: string, start: number, limit: number): string {
  let i = start;
  while (i < limit && (text[i] === ' ' || text[i] === '\t' || text[i] === '\u00a0')) {
    i += 1;
  }
  if (i >= limit || (text[i] !== '(' && text[i] !== '（')) {
    return '';
  }
  const openStart = i;
  let depth = 0;
  while (i < limit) {
    const ch = text[i]!;
    if (ch === '\n' || ch === '|') {
      return '';
    }
    if (ch === '(' || ch === '（') {
      depth += 1;
    } else if (ch === ')' || ch === '）') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(openStart, i + 1);
      }
    }
    i += 1;
  }
  return '';
}

const METRIC_PREFIX_CHAR_PATTERN =
  /[A-Za-z0-9_./\\:@$#+~&%^=<>\u00ad\u200b-\u200d\u2010-\u2013\u2060\u2212\ufeff\uff05\uff06\uff0d\uff0e\uff0f\uff1c\uff1d\uff1e-]/;

function stripMarkdownBlockquotePrefixes(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    let pos = 0;
    while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t')) {
      pos += 1;
    }
    if (pos < line.length && line[pos] === '>') {
      pos += 1;
      while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t' || line[pos] === '>')) {
        pos += 1;
      }
      lines[i] = line.slice(pos);
    }
  }
  return lines.join('\n');
}

function extractPrecedingMetricToken(
  text: string,
  matchIndex: number,
  matchLength: number,
  minPrefixStart: number,
): {
  readonly start: number;
  readonly end: number;
  readonly prefix: string;
  readonly raw: string;
} {
  let prefixStart = matchIndex;
  while (prefixStart > minPrefixStart && METRIC_PREFIX_CHAR_PATTERN.test(text[prefixStart - 1]!)) {
    prefixStart -= 1;
  }
  const end = matchIndex + matchLength;
  const gluedToPrevious =
    prefixStart === minPrefixStart &&
    minPrefixStart > 0 &&
    METRIC_PREFIX_CHAR_PATTERN.test(text[minPrefixStart - 1]!);
  let prefix = text.slice(prefixStart, matchIndex);
  let raw = text.slice(prefixStart, end);
  if (gluedToPrevious && /^[A-Za-z0-9]*$/.test(prefix)) {
    const glueChar = text[minPrefixStart - 1]!;
    prefix = `${glueChar}${prefix}`;
    raw = `${glueChar}${raw}`;
  }
  return {
    start: prefixStart,
    end,
    prefix,
    raw,
  };
}

interface HonestySentenceSegment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly endDelim: string;
}

function isSentenceDotDelimiter(text: string, idx: number): boolean {
  const nextCh = idx + 1 < text.length ? text[idx + 1]! : '';
  if (nextCh !== '' && !/\s/.test(nextCh)) {
    return false;
  }
  if (idx > 0 && text[idx - 1]! >= '0' && text[idx - 1]! <= '9') {
    let j = idx - 1;
    while (j >= 0 && text[j]! >= '0' && text[j]! <= '9') {
      j -= 1;
    }
    while (j >= 0 && (text[j] === ' ' || text[j] === '\t' || text[j] === '\u00a0')) {
      j -= 1;
    }
    if (j < 0 || text[j] === '\n') {
      return false;
    }
  }
  return true;
}

function isSentenceStopChar(text: string, idx: number): boolean {
  const ch = text[idx]!;
  if (
    ch === '。' ||
    ch === '；' ||
    ch === ';' ||
    ch === '！' ||
    ch === '!' ||
    ch === '？' ||
    ch === '?'
  ) {
    return true;
  }
  return ch === '.' && isSentenceDotDelimiter(text, idx);
}

function splitTopLevelParenSegments(inner: string): string[] {
  const segs: string[] = [];
  let depth = 0;
  let segStart = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (ch === '\n' || ch === '|') {
      segs.push(inner.slice(segStart, i));
      segStart = i + 1;
      depth = 0;
      continue;
    }
    if (ch === '(' || ch === '（') {
      depth += 1;
      continue;
    }
    if (ch === ')' || ch === '）') {
      if (depth > 0) {
        depth -= 1;
      }
      continue;
    }
    if (depth === 0 && isSentenceStopChar(inner, i)) {
      segs.push(inner.slice(segStart, i));
      segStart = i + 1;
    }
  }
  segs.push(inner.slice(segStart));
  return segs;
}

function splitDepthAwareSentenceSegments(text: string): HonestySentenceSegment[] {
  const segments: HonestySentenceSegment[] = [];
  let depth = 0;
  let segStart = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n' || ch === '|') {
      segments.push({
        start: segStart,
        end: i,
        text: text.slice(segStart, i),
        endDelim: ch,
      });
      segStart = i + 1;
      depth = 0;
      continue;
    }
    if (ch === '(' || ch === '（') {
      depth += 1;
      continue;
    }
    if (ch === ')' || ch === '）') {
      if (depth > 0) {
        depth -= 1;
      }
      continue;
    }
    if (depth === 0 && isSentenceStopChar(text, i)) {
      segments.push({
        start: segStart,
        end: i,
        text: text.slice(segStart, i),
        endDelim: ch,
      });
      segStart = i + 1;
    }
  }
  segments.push({
    start: segStart,
    end: text.length,
    text: text.slice(segStart),
    endDelim: '',
  });
  return segments;
}

function buildMatchedParenCloseIndices(text: string): Int32Array {
  const matchClose = new Int32Array(text.length);
  matchClose.fill(-1);
  const openStack: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '(' || ch === '（') {
      openStack.push(i);
    } else if ((ch === ')' || ch === '）') && openStack.length > 0) {
      const openIdx = openStack.pop()!;
      matchClose[openIdx] = i;
    }
  }
  return matchClose;
}

function buildMatchedParenOpenIndices(text: string): Int32Array {
  const matchOpen = new Int32Array(text.length);
  matchOpen.fill(-1);
  const openStack: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n' || ch === '|') {
      openStack.length = 0;
      continue;
    }
    if (ch === '(' || ch === '（') {
      openStack.push(i);
    } else if ((ch === ')' || ch === '）') && openStack.length > 0) {
      const openIdx = openStack.pop()!;
      matchOpen[i] = openIdx;
    }
  }
  return matchOpen;
}

export function upperBoundByEnd(
  spans: ReadonlyArray<{ readonly end: number }>,
  target: number,
): number {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid]!.end <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function lowerBoundByStart(
  spans: ReadonlyArray<{ readonly start: number }>,
  target: number,
  startIdx = 0,
): number {
  let lo = startIdx;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid]!.start < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * [R41-A5 / R42-6b / R44-5 / R46-A / R47-C4 / R48-B2 / R52-9] Validates `docs/PLAYTEST.md`
 * honesty & provenance invariants: canonical ashling/elite naming (banning legacy names),
 * prohibited terminology guard, SSOT card pool ratio parity, declared `github/main@<hash>`
 * consistency (+ optional `expectedMainCommit`), PNG magic/IHDR/size/prefix checks,
 * debut-tide consistency, and high-variance (`spreadRatio > 15%`) A/B disclosure rules.
 */
export function validatePlaytestDocHonesty(
  markdown: string,
  screensDir: string,
  options?: PlaytestDocHonestyOptions,
): PlaytestDocHonestyResult {
  const errors: string[] = [];
  if (typeof markdown !== 'string') {
    errors.push(`Invalid markdown input: expected string (got ${formatSafeValue(markdown)})`);
    return {
      ok: false,
      errors,
      cardPoolRatio: null,
      linkedPngs: [],
      maxCitedSpreadPct: null,
    };
  }
  let validOptions: PlaytestDocHonestyOptions | undefined;
  if (options !== undefined) {
    if (!isPlainObject(options)) {
      errors.push(`Invalid options input: expected plain object (got ${formatSafeValue(options)})`);
    } else {
      validOptions = options;
    }
  }
  const plainMarkdown = stripInlineMarkdownFormatting(markdown);

  const canonical10 = `#10 ${EXPANSION_ASHLING_BY_ID['flare-skitter']!.name}`;
  const canonical11 = `#11 ${EXPANSION_ASHLING_BY_ID['cinder-brood']!.name}`;
  const canonical12 = `#12 ${EXPANSION_ASHLING_BY_ID['kiln-ram']!.name}`;

  if (!plainMarkdown.includes(canonical10)) {
    errors.push(`Missing canonical ${canonical10} reference`);
  }
  if (validOptions?.requireFullExpansionRoster) {
    if (!plainMarkdown.includes(canonical11)) {
      errors.push(`Missing canonical ${canonical11} reference`);
    }
    if (!plainMarkdown.includes(canonical12)) {
      errors.push(`Missing canonical ${canonical12} reference`);
    }
  }
  for (let i = 0; i < FORBIDDEN_LEGACY_NAMES.length; i += 1) {
    const legacyName = FORBIDDEN_LEGACY_NAMES[i]!;
    if (plainMarkdown.includes(legacyName)) {
      errors.push(`Contains forbidden legacy name "${legacyName}"`);
    }
  }

  const prohibitedPattern = new RegExp('\\b\\u0077ave\\b|\\u007aombie|\\u50f5\\u5c38', 'i');
  if (prohibitedPattern.test(plainMarkdown)) {
    errors.push('Contains prohibited terminology');
  }

  const liveCardTotal = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
  const declaresUnlockAllFalse = /unlockAllCards\s*[:=]\s*false\b/i.test(plainMarkdown);
  const declaresUnlockAllTrue = /unlockAllCards\s*[:=]\s*true\b/i.test(plainMarkdown);
  if (declaresUnlockAllFalse && declaresUnlockAllTrue) {
    errors.push('Conflicting unlockAllCards declarations: document contains both true and false');
  }
  const cardPoolPattern = /\b(\d+)\/(\d+)\s*实时卡池/g;
  let cardPoolRatio: { readonly active: number; readonly total: number } | null = null;
  let cardPoolMatches = 0;
  for (const match of plainMarkdown.matchAll(cardPoolPattern)) {
    cardPoolMatches += 1;
    const active = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isInteger(active) || !Number.isInteger(total) || active <= 0 || total <= 0 || active > total) {
      errors.push(`Invalid live card pool ratio "${match[0]}": expected 0 < X <= Y`);
    } else if (
      validOptions?.exactCardTotal !== undefined
        ? total !== validOptions.exactCardTotal
        : total < 20 || total > liveCardTotal
    ) {
      errors.push(
        validOptions?.exactCardTotal !== undefined
          ? `Card pool total mismatch in "${match[0]}": expected exact SSOT total ${formatSafeValue(validOptions.exactCardTotal)}, got ${total}`
          : `Card pool total out of live SSOT bounds [20, ${liveCardTotal}] in "${match[0]}": got ${total}`,
      );
    } else if (declaresUnlockAllFalse && total - active !== META_GATED_CARD_IDS.size) {
      errors.push(
        `Card pool delta mismatch under unlockAllCards=false in "${match[0]}": expected total - active === META_GATED_CARD_IDS.size (${META_GATED_CARD_IDS.size}), got ${total - active}`,
      );
    } else if (declaresUnlockAllTrue && active !== total) {
      errors.push(
        `Card pool mismatch under unlockAllCards=true in "${match[0]}": expected active === total (${total}), got ${active}`,
      );
    } else if (cardPoolRatio === null) {
      cardPoolRatio = { active, total };
    } else if (cardPoolRatio.active !== active || cardPoolRatio.total !== total) {
      errors.push(
        `Conflicting live card pool declaration "${match[0]}" vs earlier "${cardPoolRatio.active}/${cardPoolRatio.total}"`,
      );
    }
  }
  if (cardPoolMatches === 0) {
    errors.push('Missing explicit live card pool ratio (`X/Y` 实时卡池)');
  }

  let declaredMainPrefix: string | null = null;
  for (const hashMatch of plainMarkdown.matchAll(/github\/main@([0-9a-f]{7,40})/gi)) {
    const prefix = hashMatch[1]!.slice(0, 7).toLowerCase();
    if (declaredMainPrefix === null) {
      declaredMainPrefix = prefix;
    } else if (declaredMainPrefix !== prefix) {
      errors.push(
        `Conflicting github/main@ baseline hashes in report: github/main@${prefix} vs earlier github/main@${declaredMainPrefix}`,
      );
    }
  }
  if (declaredMainPrefix === null) {
    errors.push('Missing declared baseline commit (github/main@<hash>)');
  } else {
    for (const headingMatch of markdown.matchAll(/^#{1,6}\s+.*$/gm)) {
      const plainHeading = stripInlineMarkdownFormatting(headingMatch[0]);
      for (const hHash of plainHeading.matchAll(/\bmain@([0-9a-f]{7,40})\b/gi)) {
        const prefix = hHash[1]!.slice(0, 7).toLowerCase();
        if (prefix !== declaredMainPrefix) {
          errors.push(
            `Heading main@${prefix} mismatch against declared github/main@${declaredMainPrefix}: "${plainHeading.trim()}"`,
          );
        }
      }
    }
  }
  if (validOptions?.expectedMainCommit !== undefined) {
    if (typeof validOptions.expectedMainCommit !== 'string') {
      errors.push(
        `Invalid expectedMainCommit option (${formatSafeValue(validOptions.expectedMainCommit)}): expected 7..40 hex chars`,
      );
    } else {
      const trimmedExpected = validOptions.expectedMainCommit.trim();
      if (!/^[0-9a-f]{7,40}$/i.test(trimmedExpected)) {
        errors.push(
          `Invalid expectedMainCommit option "${validOptions.expectedMainCommit}": expected 7..40 hex chars`,
        );
      } else {
        const expectedPrefix = trimmedExpected.slice(0, 7).toLowerCase();
        if (declaredMainPrefix !== null && declaredMainPrefix !== expectedPrefix) {
          errors.push(
            `Declared github/main@${declaredMainPrefix} does not match expectedMainCommit github/main@${expectedPrefix}`,
          );
        }
      }
    }
  }

  // Verify ALL local markdown image links via canonical path resolution relative to docDir
  let checkScreenshots = true;
  const rawCheckScreenshots =
    validOptions !== undefined ? readOwnField(validOptions, 'checkScreenshots') : undefined;
  if (rawCheckScreenshots !== undefined) {
    if (typeof rawCheckScreenshots !== 'boolean') {
      errors.push(
        `Invalid checkScreenshots option (${formatSafeValue(rawCheckScreenshots)}): expected boolean`,
      );
    } else {
      checkScreenshots = rawCheckScreenshots;
    }
  }

  const uniquePngs = new Set<string>();
  if (checkScreenshots) {
    const defaultDocsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..', 'docs');
    const screensDirValid = typeof screensDir === 'string' && screensDir.trim().length > 0;
    if (!screensDirValid) {
      errors.push(
        `Invalid screensDir input: expected non-empty string (got ${formatSafeValue(screensDir)})`,
      );
    }
    let docDir: string | null = defaultDocsDir;
    if (validOptions?.docDir !== undefined) {
      if (typeof validOptions.docDir !== 'string' || validOptions.docDir.trim().length === 0) {
        errors.push(
          `Invalid docDir option: expected non-empty string (got ${formatSafeValue(validOptions.docDir)})`,
        );
        docDir = null;
      } else {
        docDir = validOptions.docDir;
      }
    }

    if (screensDirValid && docDir !== null) {
      const screensDirResolved = resolve(screensDir);
      const projectScreensDirResolved = resolve(docDir, '../tools/playtest/screens');
      const allMarkdownImgPattern = /!\[[^\]]*\]\(([^)]*)\)/g;
      for (const imgMatch of markdown.matchAll(allMarkdownImgPattern)) {
        const rawTarget = imgMatch[1]?.trim() ?? '';
        if (rawTarget.length === 0) {
          errors.push(`Invalid empty markdown image link target: ${imgMatch[0]}`);
          continue;
        }
        if (/^https?:\/\//i.test(rawTarget)) {
          continue;
        }
        const resolvedPath = resolve(docDir, rawTarget);
        const relActualScreens = relativeIfInsideDir(resolvedPath, screensDirResolved);
        const relProjectScreens = relativeIfInsideDir(resolvedPath, projectScreensDirResolved);
        const relScreenPath = relActualScreens ?? relProjectScreens;
        if (relScreenPath !== null) {
          if (!/^[A-Za-z0-9._-]+\.png$/.test(relScreenPath) || relScreenPath.includes('..')) {
            errors.push(`Invalid screenshot link target: ${rawTarget}`);
            continue;
          }
          uniquePngs.add(relScreenPath);
        } else {
          if (!existsSync(resolvedPath)) {
            errors.push(`Broken local markdown image link outside screens/: ${rawTarget}`);
            continue;
          }
          const readRes = readRegularFileBytesSafe(resolvedPath);
          if (readRes.bytes === null) {
            errors.push(
              `Invalid local markdown image outside screens/ (${readRes.reason ?? 'unreadable'}): ${rawTarget}`,
            );
            continue;
          }
          if (readRes.bytes.byteLength <= 10_000 || !hasValidPngMagicHeader(readRes.bytes)) {
            errors.push(`Invalid local markdown image (size/PNG IHDR check failed): ${rawTarget}`);
          }
        }
      }
    }
    const checkedPngs = Array.from(uniquePngs);
    if (screensDirValid && docDir !== null) {
      if (checkedPngs.length < 8) {
        errors.push(`Expected >= 8 unique linked screenshots under ../tools/playtest/screens/, found ${checkedPngs.length}`);
      }
      for (let i = 0; i < checkedPngs.length; i += 1) {
        const fileName = checkedPngs[i]!;
        if (declaredMainPrefix !== null && !fileName.toLowerCase().startsWith(`${declaredMainPrefix}-`)) {
          errors.push(
            `Screenshot filename prefix mismatch: "${fileName}" does not match declared github/main@${declaredMainPrefix}`,
          );
        }
        const fullPath = join(screensDir, fileName);
        if (!existsSync(fullPath)) {
          errors.push(`Linked screenshot missing on disk: ${fileName}`);
          continue;
        }
        const readRes = readRegularFileBytesSafe(fullPath);
        if (readRes.bytes === null) {
          errors.push(
            `Linked screenshot unreadable (${readRes.reason ?? 'not a regular file'}): ${fileName}`,
          );
          continue;
        }
        if (readRes.bytes.byteLength <= 10_000) {
          errors.push(`Linked screenshot undersized (${readRes.bytes.byteLength} bytes <= 10000): ${fileName}`);
        }
        if (!hasValidPngMagicHeader(readRes.bytes)) {
          errors.push(`Linked screenshot failed PNG magic / IHDR signature check: ${fileName}`);
        }
      }
    }
  }
  const linkedPngs = Array.from(uniquePngs);

  // [R47-C4 / R48-B2 / R52-9] Debut-tide consistency check against canonical
  // ASHLING_DEBUT_BY_TIDE + EXPANSION_ELITE_VARIANTS (legacy elite names are banned above).
  const debutByName = new Map<string, number>();
  const registerDebut = (name: string, debutTide: number): void => {
    const prev = debutByName.get(name);
    if (prev === undefined || debutTide > prev) {
      debutByName.set(name, debutTide);
    }
  };
  for (const entry of Object.values(ASHLING_DEBUT_BY_TIDE)) {
    registerDebut(entry.name, entry.debutTide);
  }
  for (let vi = 0; vi < EXPANSION_ELITE_VARIANTS.length; vi += 1) {
    const variant = EXPANSION_ELITE_VARIANTS[vi]!;
    registerDebut(variant.name, variant.debutTide);
    const dotless = variant.name.replace(/·/g, '');
    if (dotless !== variant.name) {
      registerDebut(dotless, variant.debutTide);
    }
  }
  const debutEntries = Array.from(debutByName.entries())
    .map(([name, debutTide]) => ({ name, debutTide }))
    .sort((a, b) => b.name.length - a.name.length);

  const throttleTierPattern =
    /(?<![A-Za-z0-9_])T[0-3](?:\s*[-–~～至/]\s*T?[0-3])*(?:\s*档)?(?:\s*(?:→|->)\s*T[0-3](?:\s*[-–~～至/]\s*T?[0-3])*(?:\s*档)?)+(?![A-Za-z0-9_=%])|(?<![A-Za-z0-9_])T[0-3](?:\s*(?:[-–~～至/]|→|->)\s*T?[0-3])*\s*档(?![A-Za-z0-9_=%])/g;
  const throttleContextPattern =
    /(?:切档|换档|升档|降档|反弹|回弹|滞档|锁档|省热|急射|超频|(?<![0-9])[0-3]\s*档)/;
  // [R67-5 / R69-4] Apply matching hyphen negative lookbehind to Branch 1 and capture unbounded
  // positive integers so out-of-cap ranges (e.g. T5-T1001) are consumed whole and filtered by MAX_ENDLESS_TIDE_CAP.
  const tideMentionPattern =
    /(?:(?<![A-Za-z0-9_])(?<![A-Za-z0-9_]-)T([1-9]\d*)\s*([-–~～至]|→|->)\s*T?([1-9]\d*)(?![A-Za-z0-9_=%])|第\s*([1-9]\d*)\s*([-–~～至]|→|->)\s*([1-9]\d*)\s*潮|(?<![A-Za-z0-9_])[Tt][Ii][Dd][Ee][\s-]*([1-9]\d*)\s*([-–~～至]|→|->)\s*(?:[Tt][Ii][Dd][Ee][\s-]*|T)?([1-9]\d*)(?![A-Za-z0-9_=%])|(?<![A-Za-z0-9_])(?<![A-Za-z0-9_]-)T([1-9]\d*)(?![A-Za-z0-9_=%])|第\s*([1-9]\d*)\s*潮|(?<![A-Za-z0-9_])[Tt][Ii][Dd][Ee][\s-]*([1-9]\d*)(?![A-Za-z0-9_=%]))/g;
  const scopeUnits = splitHonestyScopeUnits(markdown);
  for (let ui = 0; ui < scopeUnits.length; ui += 1) {
    const unitForDebut = stripInlineMarkdownFormatting(
      scopeUnits[ui]!.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1'),
    );
    const debutClauses = unitForDebut.split(/[。；;]/);
    for (let ci = 0; ci < debutClauses.length; ci += 1) {
      const clause = debutClauses[ci]!;
      const clauseForTides = clause.replace(throttleTierPattern, (m, offset: number) => {
        const mentionsTier0 = /(?<![A-Za-z0-9_])T?0(?![0-9])/.test(m);
        const hasExplicitTierSuffix = /档/.test(m);
        if (mentionsTier0 || hasExplicitTierSuffix) {
          return ' '.repeat(m.length);
        }
        let subStart = 0;
        for (const sm of clause.slice(0, offset).matchAll(/[，,|]/g)) {
          const endIdx = (sm.index ?? 0) + sm[0].length;
          if (endIdx > subStart) {
            subStart = endIdx;
          }
        }
        const subAfter = /[，,|]/.exec(clause.slice(offset + m.length));
        const subEnd = subAfter ? offset + m.length + subAfter.index : clause.length;
        if (throttleContextPattern.test(clause.slice(subStart, subEnd))) {
          return ' '.repeat(m.length);
        }
        return m;
      });
      const tides: Array<{ readonly idx: number; readonly end: number; readonly tide: number; readonly raw: string }> = [];
      for (const tm of clauseForTides.matchAll(tideMentionPattern)) {
        const rangeStart = tm[1] ?? tm[4] ?? tm[7];
        const rangeConn = tm[2] ?? tm[5] ?? tm[8];
        const rangeEnd = tm[3] ?? tm[6] ?? tm[9];
        const single = tm[10] ?? tm[11] ?? tm[12];
        let tideNum: number;
        if (rangeStart !== undefined && rangeEnd !== undefined) {
          const s = Number(rangeStart);
          const e = Number(rangeEnd);
          if (
            !Number.isSafeInteger(s) ||
            !Number.isSafeInteger(e) ||
            s < 1 ||
            s > MAX_ENDLESS_TIDE_CAP ||
            e < 1 ||
            e > MAX_ENDLESS_TIDE_CAP
          ) {
            continue;
          }
          tideNum = (rangeConn === '→' || rangeConn === '->') && s > e ? e : Math.max(s, e);
        } else {
          tideNum = Number(single);
        }
        if (Number.isSafeInteger(tideNum) && tideNum >= 1 && tideNum <= MAX_ENDLESS_TIDE_CAP) {
          const startIdx = tm.index ?? 0;
          tides.push({ idx: startIdx, end: startIdx + tm[0].length, tide: tideNum, raw: tm[0] });
        }
      }
      if (tides.length === 0) {
        continue;
      }

      interface MatchedDebutEntity {
        readonly name: string;
        readonly debutTide: number;
        readonly start: number;
        readonly end: number;
        readonly ownParen: { readonly start: number; readonly end: number } | null;
      }
      const claimed = new Uint8Array(clause.length);
      const matchedEntities: MatchedDebutEntity[] = [];
      for (let ei = 0; ei < debutEntries.length; ei += 1) {
        const entry = debutEntries[ei]!;
        let pos = clause.indexOf(entry.name);
        while (pos !== -1) {
          const end = pos + entry.name.length;
          let overlaps = false;
          for (let k = pos; k < end; k += 1) {
            if (claimed[k] !== 0) {
              overlaps = true;
              break;
            }
          }
          if (!overlaps) {
            for (let k = pos; k < end; k += 1) {
              claimed[k] = 1;
            }
            const attachedParen = /^\s*[（(]([^）)]*)[）)]/.exec(clause.slice(end));
            const ownParen =
              attachedParen !== null ? { start: end, end: end + attachedParen[0].length } : null;
            matchedEntities.push({
              name: entry.name,
              debutTide: entry.debutTide,
              start: pos,
              end,
              ownParen,
            });
          }
          pos = clause.indexOf(entry.name, end);
        }
      }

      const isInsideSpan = (
        t: { readonly idx: number; readonly end: number },
        span: { readonly start: number; readonly end: number },
      ): boolean => t.idx >= span.start && t.end <= span.end;

      for (let mi = 0; mi < matchedEntities.length; mi += 1) {
        const ent = matchedEntities[mi]!;
        const ownParenTides =
          ent.ownParen !== null ? tides.filter((t) => isInsideSpan(t, ent.ownParen!)) : [];
        const outsideTides = tides.filter((t) => {
          if (ent.ownParen !== null && isInsideSpan(t, ent.ownParen)) {
            return false;
          }
          for (let oj = 0; oj < matchedEntities.length; oj += 1) {
            if (oj === mi) continue;
            const otherParen = matchedEntities[oj]!.ownParen;
            if (otherParen !== null && isInsideSpan(t, otherParen)) {
              return false;
            }
          }
          return true;
        });

        const checkedTides: Array<{ readonly idx: number; readonly end: number; readonly tide: number; readonly raw: string }> = [
          ...ownParenTides,
        ];

        let subStart = 0;
        for (const sm of clause.slice(0, ent.start).matchAll(/[，,]/g)) {
          const endIdx = (sm.index ?? 0) + sm[0].length;
          if (endIdx > subStart) {
            subStart = endIdx;
          }
        }
        const afterEntityStart = ent.ownParen ? ent.ownParen.end : ent.end;
        const subAfter = /[，,]/.exec(clause.slice(afterEntityStart));
        const subEnd = subAfter ? afterEntityStart + subAfter.index : clause.length;
        const localOutsideTides = outsideTides.filter((t) => t.idx >= subStart && t.idx < subEnd);

        if (ownParenTides.length > 0) {
          if (localOutsideTides.length > 0) {
            let localAssoc = localOutsideTides[0]!;
            for (let ti = 0; ti < localOutsideTides.length; ti += 1) {
              if (localOutsideTides[ti]!.idx < ent.start) {
                localAssoc = localOutsideTides[ti]!;
              }
            }
            checkedTides.push(localAssoc);
          } else {
            let nearestPreceding: (typeof outsideTides)[number] | null = null;
            for (let ti = 0; ti < outsideTides.length; ti += 1) {
              if (outsideTides[ti]!.idx < ent.start) {
                nearestPreceding = outsideTides[ti]!;
              }
            }
            if (nearestPreceding !== null) {
              const hasInterveningEntity = matchedEntities.some(
                (other) => other.start >= nearestPreceding!.end && other.end <= ent.start,
              );
              if (!hasInterveningEntity) {
                checkedTides.push(nearestPreceding);
              }
            }
          }
        } else if (outsideTides.length > 0) {
          const candidateTides = localOutsideTides.length > 0 ? localOutsideTides : outsideTides;
          let assoc = candidateTides[0]!;
          for (let ti = 0; ti < candidateTides.length; ti += 1) {
            if (candidateTides[ti]!.idx < ent.start) {
              assoc = candidateTides[ti]!;
            }
          }
          checkedTides.push(assoc);
        }

        for (let ci2 = 0; ci2 < checkedTides.length; ci2 += 1) {
          const assoc = checkedTides[ci2]!;
          if (assoc.tide < ent.debutTide) {
            errors.push(
              `Debut-tide inconsistency: "${ent.name}" (debutTide=T${ent.debutTide}) cannot appear at ${assoc.raw} (T${assoc.tide}) in "${clause.trim().slice(0, 80)}"`,
            );
            break;
          }
        }
      }
    }
  }

  const plainMarkdownForNonFinite = stripInlineMarkdownFormatting(
    stripMarkdownBlockquotePrefixes(markdown),
  );
  const nonFiniteSpreadPattern = /spreadRatio\s*[:=：＝≈~～为]\s*[-+]?(?:Infinity|NaN)\b/gi;
  let prevNonFiniteEnd = 0;
  for (const nonFiniteMatch of plainMarkdownForNonFinite.matchAll(nonFiniteSpreadPattern)) {
    const token = extractPrecedingMetricToken(
      plainMarkdownForNonFinite,
      nonFiniteMatch.index ?? 0,
      nonFiniteMatch[0].length,
      prevNonFiniteEnd,
    );
    prevNonFiniteEnd = token.end;
    errors.push(`Non-finite spreadRatio citation is forbidden in report: "${token.raw}"`);
  }

  const p50ThresholdPct = DEFAULT_P50_WARN_THRESHOLD_RATIO * 100;
  const p95ThresholdPct = DEFAULT_TAIL_P95_WARN_THRESHOLD_RATIO * 100;
  const p99ThresholdPct = DEFAULT_TAIL_P99_WARN_THRESHOLD_RATIO * 100;
  const primaryP50SpreadPrefixes = new Set<string>(['', 'simactive', 'p50', 'simactivep50']);
  const recognizedSpreadPrefixes = new Set<string>([
    '',
    'simactive',
    'p50',
    'simactivep50',
    'p95',
    'simactivep95',
    'p99',
    'simactivep99',
  ]);
  const spreadPattern =
    /spreadRatio\s*[:=：＝≈~～为]\s*([-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?)([ \t\u00a0]*[%％])?/gi;
  const negatedCaveatPattern =
    /(?:无需|无须|不需(?:要)?|不必|不用|没必要|不依赖)\s*(?:(?:再|做|进行|执行|开展)\s*){0,2}(?:交错\s*)?A\/B|(?:无|没有|非|并非|不是|不存在|不属(?:于)?|不算|不构成|未出现|忽略|排除)\s*高方差|高方差\s*(?:已|已经|可|可以|被|已被|无需|无须|不必|不用)[^。；;！？!?\n|]{0,20}?(?:消除|解除|忽略|排除|解决)|(?:(?<!不)可直接归因|(?<!不[得可能应]|不可以|勿|切勿|严禁|禁止|无法|不宜)直接归因)|\bno\s+(?:interleaved\s+)?A\/B\b|\bignore[ds]?\s+high\s+variance\b/i;
  const positiveProofClaimPattern =
    /(?:(?<!不[能可足会应]|无法|未能|尚未|并未|未曾|未获|未|难以|不足以|切勿|勿)(?:证明|确证|确认|证实|验证|表明|说明|印证)了|(?<!不[能可足会应]|无法|未能|尚未|并未|未曾|未获|未|难以|不足以|切勿|勿|有待|待|须|需|(?:须|需|应|待|有待|请)[^。；;！？!?\n|，,]{0,16}(?:A\/B\s*(?:(?:复测|对比)\s*)?(?:以|来)?|(?:以|来|再|进一步|复测|对比)\s*))(?:证明|确证|确认|证实|验证|表明|说明|印证)(?!了)|(?<!不)可证)[^。；;！？!?\n|]{0,28}?(?:优化|生效|有效|提升|改善|提速|降耗|降低|回退|退化|变快|变慢|收益|成立)|(?:(?<!不[能可足会应]|无法|未能|尚未|并未|未曾|未获|未|难以|不足以|切勿|勿)(?:证明|确认|证实|验证)了|(?<!不[能可足会应]|无法|未能|尚未|并未|未曾|未获|未|难以|不足以|切勿|勿|有待|待|须|需|(?:须|需|应|待|有待|请)[^。；;！？!?\n|，,]{0,16}(?:A\/B\s*(?:(?:复测|对比)\s*)?(?:以|来)?|(?:以|来|再|进一步|复测|对比)\s*))(?:证明|确认|证实|验证)(?!了))[^。；;！？!?\n|]{0,16}?(?:本提交|本版本|本次改动|改动)[^。；;！？!?\n|]{0,16}?(?:有效|生效|优化|提升|改善|降耗)|(?:优化|性能提升|帧耗(?:降低|下降|改善|回退|退化)|提速|降耗|改善|提升|收益|回退|退化|加速)[^。；;！？!?\n|]{0,24}?(?<!未能|未曾|尚未|并未|未|不[能可会应]|无法|难以|非|并非|无|尚)(?:已(?:经)?(?:获|被|得到|得以)?|获(?:得)?|被|得到|得以|确已|均已)[^。；;！？!?\n|，,未不无非尚难]{0,4}(?:证明|确证|确认|证实|验证|印证)|(?:(?<!不)可归因于|(?<!不[能可足会应]|无法|未能|尚未|并未|难以|不足以|切勿|勿)归因于)[^。；;！？!?\n|]{0,16}?(?:本提交|本版本|优化|改动)|\b(?<!not\s+|cannot\s+|can't\s+|never\s+|doesn't\s+|don't\s+|didn't\s+|to\s+)(?:proves?|confirms?|demonstrates?|verifies?)\b[^.;!?\n|]{0,40}?\b(?:optimization|improvement|speedup|gain|regression)\b|\b(?:optimization|improvement|speedup|gain|regression)\b[^.;!?\n|]{0,30}?\b(?:(?:is|was|are|were|has\s+been|have\s+been)\s+)?(?<!\bnot\s+|\bnot\s+been\s+|\bnot\s+yet\s+|\bnot\s+yet\s+been\s+|\bnever\s+|\bnever\s+been\s+|\bno\s+|n't\s+|n't\s+been\s+|\bcannot\s+be\s+|\bcan't\s+be\s+|\bto\s+be\s+|\bmust\s+be\s+|\bshould\s+be\s+|\bneeds?\s+to\s+be\s+)(?:proven|proved|confirmed|verified|demonstrated)\b/i;
  const highVarFalsePattern = /highVarianceWarning\s*[:=：＝]\s*false\b/gi;
  const sameRunGapToken =
    '(?:(?:p50|tail|simActive(?:P50|P95|P99)?|p95|p99)?highVarianceWarning[ \\t\\u00a0]*[:=：＝][ \\t\\u00a0]*(?:true|false|n\\/a)|issues[ \\t\\u00a0]*[:=：＝][ \\t\\u00a0]*(?:\\d+|n\\/a))';
  const sameRunMetricGapPattern = new RegExp(
    `^[ \\t\\u00a0,，、/]*(?:${sameRunGapToken}(?:[ \\t\\u00a0,，、/]+|$))*$`,
    'i',
  );
  const trailingSameRunGapPattern = new RegExp(
    `^(?:[ \\t\\u00a0]+${sameRunGapToken})*[ \\t\\u00a0]*$`,
    'i',
  );
  const positiveCaveatPattern = /(?:交错\s*A\/B|A\/B\s*(?:复测|对比|验证)|高方差)/i;
  const prescriptiveAbDisclaimerPattern =
    /(?:(?:须|需|应|必须|需要|请)[^。；;！？!?\n|]{0,20}?(?:交错\s*A\/B|A\/B\s*(?:复测|对比|验证))|\b(?:must|requires?|needs?)\s+(?:an?\s+)?interleaved\s+A\/B\b)/i;
  const multiClauseDelimPattern = /(?:——|[。；;！？!?，,、：:\n()（）|]|(?<!(?:^|\n)\s*\d+)\.(?=\s|$))/g;
  const hwClauseDelimPattern = /(?:[。；;！？!?\n()（）|]|(?<!(?:^|\n)\s*\d+)\.(?=\s|$))/g;
  const historicalRefPattern =
    /(?:历史|旧版|早期|更早|此前|上[一]?版|\bhistorical\b|\bprevious\b|\bprior\b|\blegacy\b|\bold\s+(?:build|version)\b)/i;
  const crossVersionComparePattern =
    /(?:(?<!比)较(?!小|大|低|高|稳|好|差|少|多|长|短|快|慢|轻|重|为)|相比|对比|比起|对照|相较|(?<!可|占|配|噪|宽|高|长|价|百分)比(?!例|率|值|如|分|性|特|较(?:小|大|低|高|稳|好|差|少|多|长|短|快|慢|轻|重|为))|相对(?!较?[小大低高稳好差少多长短快慢轻重])|优于|高于|低于|领先|超越|与\s*(?:(?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,40}\b|上[一]?版|旧版|历史|基线)|\bvs\.?\b|\bversus\b|\bagainst\b|\brelative\s+to\b|\bcompared\s+(?:to|with)\b|\b(?:over|from)\s+(?:(?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,40}\b|baseline\b|previous\b|legacy\b|old\b))/i;
  const disclaimerOnlyComparePattern =
    /(?:仅(?:作|供|用于)?(?:趋势)?(?:对比|对照|参考)|(?:for|as)\s+(?:comparison|reference)\s+only)/gi;
  const stripDisclaimerOnlyCompare = (text: string): string =>
    text.replace(disclaimerOnlyComparePattern, '');
  const normalizeSpaceRuns = (text: string): string =>
    text.replace(/[^\S\n]+/g, ' ').replace(/ ?(?:\n ?)+/g, '\n');
  const matchWithPrefixGuard = (
    text: string,
    pattern: RegExp,
    isBlockedPrefix: (prefix: string, match: RegExpExecArray) => boolean,
    prefixWindow = 64,
  ): boolean => {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      const start = m.index;
      const prefix = text.slice(Math.max(0, start - prefixWindow), start);
      if (!isBlockedPrefix(prefix, m)) {
        return true;
      }
      if (m[0].length === 0) {
        pattern.lastIndex += 1;
      }
    }
    return false;
  };
  const pureHistoricalAttributionZhPattern =
    /^(?:(?:该|此|上述|该项|此项|本项)?(?:高方差|告警|波动|数值|旧值|数据|结果|指标|记录|问题|现象)\s?)?(?:(?:(?:(?:均|都|皆|全|亦|也)(?:仅|只)?|(?:仅|只))(?:限(?:于)?|针对|指|见于|属于?|为|系|乃|出自|源自|来自|源于|系属|仅属|只属|仅限|只限|仅为|只为|仅系|只系)?|(?:限(?:于)?|针对|指|见于|属于?|为|系|乃|出自|源自|来自|源于|系属|仅属|只属|仅限|只限|仅为|只为|仅系|只系))\s?)?(?:(?:已过时|过时|已废弃|已失效|已过期)\s?(?:的\s?)?)?(?:(?:[0-9a-f]{7,40}|v\d+(?:\.\d+)*)\s)?(?:历史(?:旧版|旧值|版本|构建|基线|记录|数据|数值|参考|问题|情况|现象|结果|采样|实测|遗留)?|旧版(?:本|旧值|构建|基线|记录|数据|数值|参考|问题|情况|现象|结果|采样|实测|遗留)?|早期(?:旧版|旧值|版本|构建|基线|记录|数据|数值|参考|问题|情况|现象|结果|采样|实测|遗留)?|更早(?:的)?(?:旧版|旧值|版本|构建|基线|记录|数据|数值|参考|问题|情况|现象|结果|采样|实测|遗留)?|此前(?:的)?(?:旧版|旧值|版本|构建|基线|记录|数据|数值|参考|问题|情况|现象|结果|采样|实测|遗留)?|上[一]?版(?:本|旧值|构建|基线|记录|数据|数值|参考|问题|情况|现象|结果|采样|实测|遗留)?)(?:\s?(?:[0-9a-f]{7,40}|v\d+(?:\.\d+)*))?(?:\s?(?:的)?(?:旧版|旧值|版本|构建|基线|记录|数据|数值|参考|问题|情况|现象|结果|采样|实测|告警|波动|口径|遗留))?(?:\s?(?:仅此|如此|而已|罢了|存在|所有|特有|遗留|残留|所致|引起|造成|导致|中?出现|中?发生|记录|问题|数据|范围|限定|生效|适用|已过时|过时|已废弃|已失效|已过期|不代表当前(?:版本)?|不代表本版|非当前(?:版本)?))?$/i;
  const pureHistoricalAttributionEnPattern =
    /^(?:(?:(?:this|that|the) (?:warning|variance|value|number|metric|figure|result|data)|this|that|it) )?(?:(?:only|solely|strictly|just|for|from|in|of|is|was|are|were|applies? to|limited to) ){0,3}(?:the )?(?:(?:outdated|obsolete|stale|deprecated) )?(?:historical|previous|prior|legacy|old)(?: (?:build|version|run|runs|baseline|record|records|data|value|values|number|numbers|metric|metrics|figure|figures|warning|warnings|variance|issue|issues|result|results|commit|only|outdated|obsolete|stale|deprecated|[0-9a-f]{7,40}|v\d+(?:\.\d+)*)){0,4}(?: only)?$/i;
  const historicalMetaTagPattern =
    /^(?:仅(?:作|供|用于)?(?:趋势)?(?:对比|对照|参考)|不代表当前(?:版本)?|不代表本版|非当前(?:版本)?|已过时|过时|已废弃|已失效|已过期|另?注|备注|说明|见下|见上|详见|n\s?=\s?\d+|(?:for|as) (?:comparison|reference) only|not (?:the )?current(?: (?:build|version))?|outdated|obsolete|stale|deprecated|note|only)$/i;
  const isPureHistoricalAttributionClause = (raw: string): boolean => {
    const s = raw.trim();
    if (s.length === 0 || !historicalRefPattern.test(s)) {
      return false;
    }
    const len = s.length;
    const matchClose = new Int32Array(len);
    const matchOpen = new Int32Array(len);
    matchClose.fill(-1);
    matchOpen.fill(-1);
    const openStack: number[] = [];
    for (let i = 0; i < len; i += 1) {
      const ch = s[i]!;
      if (ch === '(' || ch === '（') {
        openStack.push(i);
      } else if ((ch === ')' || ch === '）') && openStack.length > 0) {
        const openIdx = openStack.pop()!;
        matchClose[openIdx] = i;
        matchOpen[i] = openIdx;
      }
    }
    let left = 0;
    let right = len;
    const peelBoundaries = (): void => {
      let changed = true;
      while (changed && left < right) {
        changed = false;
        while (left < right && /\s/.test(s[left]!)) {
          left += 1;
          changed = true;
        }
        while (right > left && /\s/.test(s[right - 1]!)) {
          right -= 1;
          changed = true;
        }
        if (left >= right) {
          break;
        }
        const firstCh = s[left]!;
        const lastCh = s[right - 1]!;
        if ((firstCh === '(' || firstCh === '（') && matchClose[left]! === right - 1) {
          left += 1;
          right -= 1;
          changed = true;
          continue;
        }
        if (
          (firstCh === '(' || firstCh === '（') &&
          (matchClose[left]! === -1 || matchClose[left]! >= right)
        ) {
          left += 1;
          changed = true;
          continue;
        }
        if (
          (lastCh === ')' || lastCh === '）') &&
          (matchOpen[right - 1]! === -1 || matchOpen[right - 1]! < left)
        ) {
          right -= 1;
          changed = true;
          continue;
        }
        if (
          lastCh === '。' ||
          lastCh === '；' ||
          lastCh === ';' ||
          lastCh === '！' ||
          lastCh === '!' ||
          lastCh === '？' ||
          lastCh === '?' ||
          lastCh === '.'
        ) {
          right -= 1;
          changed = true;
          continue;
        }
        if (
          firstCh === '另' ||
          firstCh === '注' ||
          firstCh === '备' ||
          firstCh === '说' ||
          firstCh === 'n' ||
          firstCh === 'N'
        ) {
          const head = s.slice(left, Math.min(right, left + 4));
          const labelMatch = /^(?:另?注|备注|说明|note)/i.exec(head);
          if (labelMatch !== null) {
            let colonIdx = left + labelMatch[0].length;
            while (colonIdx < right && /\s/.test(s[colonIdx]!)) {
              colonIdx += 1;
            }
            if (colonIdx < right && (s[colonIdx] === ':' || s[colonIdx] === '：')) {
              left = colonIdx + 1;
              changed = true;
              continue;
            }
          }
        }
        if (lastCh === ')' || lastCh === '）') {
          const openIdx = matchOpen[right - 1]!;
          if (openIdx > left) {
            const inner = s.slice(openIdx + 1, right - 1);
            if (
              !crossVersionComparePattern.test(stripDisclaimerOnlyCompare(inner)) &&
              !positiveCaveatPattern.test(inner)
            ) {
              right = openIdx;
              changed = true;
              continue;
            }
          }
        }
      }
    };
    peelBoundaries();
    for (let idx = left + 1; idx < right; idx += 1) {
      const ch = s[idx]!;
      if ((ch === '(' || ch === '（') && (matchClose[idx]! === -1 || matchClose[idx]! >= right)) {
        const tail = s.slice(idx + 1, right);
        if (
          !crossVersionComparePattern.test(stripDisclaimerOnlyCompare(tail)) &&
          !positiveCaveatPattern.test(tail)
        ) {
          right = idx;
          peelBoundaries();
        }
        break;
      }
    }
    if (left >= right) {
      return false;
    }
    const normalized = s.slice(left, right).replace(/\s+/g, ' ').trim();
    if (normalized.length === 0) {
      return false;
    }
    if (pureHistoricalAttributionEnPattern.test(normalized)) {
      return true;
    }
    if (/[，,、：:]/.test(normalized)) {
      const enParts = normalized
        .split(/[，,、：:]/)
        .map((p) => p.trim())
        .filter((p) => p.length > 0);
      if (enParts.length >= 2) {
        let hasEnHistoricalPart = false;
        let allEnPartsClean = true;
        for (let pi = 0; pi < enParts.length; pi += 1) {
          const part = enParts[pi]!;
          if (pureHistoricalAttributionEnPattern.test(part)) {
            hasEnHistoricalPart = true;
          } else if (!historicalMetaTagPattern.test(part)) {
            allEnPartsClean = false;
            break;
          }
        }
        if (hasEnHistoricalPart && allEnPartsClean) {
          return true;
        }
      }
    }
    if (crossVersionComparePattern.test(stripDisclaimerOnlyCompare(s))) {
      return false;
    }
    if (pureHistoricalAttributionZhPattern.test(normalized)) {
      return true;
    }
    if (/[，,、：:]/.test(normalized)) {
      const parts = normalized
        .split(/[，,、：:]/)
        .map((p) => p.trim())
        .filter((p) => p.length > 0);
      if (parts.length >= 2) {
        let hasHistoricalPart = false;
        let allPartsClean = true;
        for (let pi = 0; pi < parts.length; pi += 1) {
          const part = parts[pi]!;
          if (
            pureHistoricalAttributionZhPattern.test(part) ||
            pureHistoricalAttributionEnPattern.test(part)
          ) {
            hasHistoricalPart = true;
          } else if (!historicalMetaTagPattern.test(part)) {
            allPartsClean = false;
            break;
          }
        }
        if (hasHistoricalPart && allPartsClean) {
          return true;
        }
      }
    }
    return false;
  };
  const extractTopLevelParenText = (text: string): string => {
    const matchClose = buildMatchedParenCloseIndices(text);
    let out = '';
    for (let idx = 0; idx < text.length; idx += 1) {
      const closeIdx = matchClose[idx]!;
      if (closeIdx !== -1) {
        out += ' ';
        idx = closeIdx;
        continue;
      }
      const ch = text[idx]!;
      if (ch === '(' || ch === '（') {
        break;
      }
      out += ch;
    }
    return out.trim();
  };
  const containsSentenceStop = (text: string, start: number, end: number): boolean => {
    for (let idx = start; idx < end; idx += 1) {
      if (isSentenceStopChar(text, idx)) {
        return true;
      }
    }
    return false;
  };
  const stripNestedParensWithSentenceStop = (text: string): string => {
    const matchClose = buildMatchedParenCloseIndices(text);
    let out = '';
    for (let idx = 0; idx < text.length; idx += 1) {
      const closeIdx = matchClose[idx]!;
      if (closeIdx !== -1) {
        if (containsSentenceStop(text, idx + 1, closeIdx)) {
          out += ' ';
          idx = closeIdx;
          continue;
        }
        out += text.slice(idx, closeIdx + 1);
        idx = closeIdx;
        continue;
      }
      const ch = text[idx]!;
      if ((ch === '(' || ch === '（') && containsSentenceStop(text, idx + 1, text.length)) {
        break;
      }
      out += ch;
    }
    return out;
  };
  const hasUnclosedHistoricalParen = (text: string): boolean => {
    const matchClose = buildMatchedParenCloseIndices(text);
    let firstUnclosedStart = -1;
    for (let idx = 0; idx < text.length; idx += 1) {
      const closeIdx = matchClose[idx]!;
      if (closeIdx !== -1) {
        idx = closeIdx;
        continue;
      }
      const ch = text[idx]!;
      if (ch === '(' || ch === '（') {
        firstUnclosedStart = idx;
        break;
      }
    }
    return (
      firstUnclosedStart !== -1 &&
      historicalRefPattern.test(text.slice(firstUnclosedStart + 1))
    );
  };
  const commitHashRefPattern =
    /(?<![A-Za-z0-9_.])(?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,40}(?![A-Za-z0-9_])/i;
  const crossVersionScopePattern =
    /(?:跨版本|两版|上一版|上版|旧版|历史版|基线|相对(?!较?[小大低高稳好差少多长短快慢轻重])|(?<!比)较(?!小|大|低|高|稳|好|差|少|多|长|短|快|慢|轻|重|为)|相比|对比|比起|对照|相较|(?<!可|占|配|噪|宽|高|长|价|百分)比(?!例|率|值|如|分|性|特|较(?:小|大|低|高|稳|好|差|少|多|长|短|快|慢|轻|重|为))|与\s*(?:(?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,40}\b|上[一]?版|旧版|历史|基线)|\bvs\.?\b|\bversus\b|\bagainst\b|\brelative\s+to\b|\bprior\b|\bprevious\b|\blegacy\b|\bbaseline\b|\bcompared\s+(?:to|with)\b|\b(?:over|from)\s+(?:(?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,40}\b|baseline\b|previous\b|legacy\b|old\b)|\bbetween\s+(?:builds|versions|commits)\b)/i;
  const sameMethodologyZhPattern = /(?:(?<!相)(?:同样(?:的)?|同一|相同(?:的)?|同)口径)/g;
  const sameMethodologyZhNegPrefixPattern =
    /(?:非|并非|不是|不属(?:于)?|不算|不构成|不|未|无|脱离)\s?(?:(?:严格|完全|同机)(?:\s?的)?)?\s?(?:(?:严格|完全)(?:\s?的)?)?\s?$/;
  const sameMethodologyEnPattern =
    /\b(?:same|identical|comparable)(?:\s?\/\s?(?:same|identical|comparable))?(?:[-\s]harness)?[-\s]methodology\b/gi;
  const sameMethodologyEnNegPrefixPattern =
    /(?:\/\s?$|(?:^|[^A-Za-z0-9])(?:not|non|no|different)(?:\s(?:the|a|an|strictly|truly|fully|exact|exactly)){0,2}[-\s]$)/i;
  const hasSameMethodologyClaimText = (text: string): boolean => {
    const norm = normalizeSpaceRuns(text);
    return (
      matchWithPrefixGuard(norm, sameMethodologyZhPattern, (prefix) =>
        sameMethodologyZhNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, sameMethodologyEnPattern, (prefix) =>
        sameMethodologyEnNegPrefixPattern.test(prefix),
      )
    );
  };
  const qaHarnessSubjectSource =
    '(?:qa[-_]?harness(?:[-_]?tree[-_]?hash)?\\b|(?:(?:qa|playtest)[-\\s_])?(?<![A-Za-z0-9])harness(?![A-Za-z0-9])|(?:qa\\s?)?(?:试玩|测试|评测|压测)\\s?框架|qa\\s?框架)';
  const qaHarnessDiffForwardPattern = new RegExp(
    `${qaHarnessSubjectSource}(?:[-\\s_]{1,2}(?:(?:tree[-\\s_]{1,2})?hash|version|code|value|fingerprint|digest|版本|代码|源码|指纹|摘要))?[-\\s_]{0,2}(?:(?:已(?:经)?|曾|均|均已|确已|确实)?\\s?(?:(?:存在|有)\\s?(?:差异|变动|变化|变更|改动|漂移|不同|不一致)|发生(?:了)?\\s?(?:变更|变化|变动|改动|漂移)|未对齐|不匹配|不相等|不统一|(?:并)?(?:不同|不一致|不相同)|(?:并非|不是|非)\\s?(?:同一|相同|一致)|变更|有变|变动|变化|改动|相异|差异|漂移|各异|已改|已变|已更新|已升级|更新|升级)|!=|≠|!==|differs?\\b|mismatch(?:es|ed)?\\b|diverges?\\b|drifts?\\b|drifted\\b|diffs?\\b|(?:does|did)(?:\\snot|n't)\\smatch\\b|(?:(?:is|are|was|were|has|have|had)\\s)?(?:different|divergent|diverged|changed|modified|updated|upgraded|altered|mismatched|unequal|unmatched|non-identical|not\\s(?:the\\ssame|equal|identical|matching))\\b)`,
    'gi',
  );
  const qaHarnessDiffForwardNegPrefixZhPattern =
    /(?:无|没有|未(?:发生|出现|存在)?|不存在|零|并无|并非)\s?(?:任何\s?)?(?:(?:qa|playtest|试玩|测试|评测|压测)\s?)?$/i;
  const qaHarnessDiffForwardNegPrefixEnPattern =
    /(?:^|[^A-Za-z0-9.])(?:no|without(?:\sany)?|zero|0)[-\s_]{1,2}(?:(?:qa|playtest)[-\s_]{1,2})?$/i;
  const qaHarnessDiffReversePattern = new RegExp(
    `(?:不同|不一致|不相同|未对齐|不匹配|变更|变动|变化|改动|更新|升级|漂移|相异|\\bmismatched|\\bdifferent|\\bchanged|\\bmodified|\\bupdated|\\bupgraded|\\bdivergent|\\bdrifted|\\baltered|\\bnon-identical|\\bunequal)[-\\s_]{0,2}(?:后)?(?:的\\s?)?${qaHarnessSubjectSource}`,
    'gi',
  );
  const qaHarnessDiffReverseNegPrefixZhPattern =
    /(?:无|没有|未(?:发生|出现|存在)?|不存在|零|并无|并非|非|不)\s?(?:任何\s?)?$/;
  const qaHarnessDiffReverseNegPrefixEnPattern =
    /(?:^|[^A-Za-z0-9.])(?:no|without(?:\sany)?|zero|0|not|never|non)[-\s_]{1,2}$/i;
  const qaHarnessHashValuePattern =
    /(?:qa[-_]?harness(?:[-_]?tree[-_]?hash)?)\b\s?[:=：＝]\s?([0-9a-f]{7,64})\b/gi;
  const qaHarnessHashTransitionPattern = new RegExp(
    `${qaHarnessSubjectSource}\\s?(?:(?:hash|version|版本)\\s?)?(?:[:=：＝]\\s?)?(?:从\\s?|from\\s)?([0-9a-f]{7,64})\\s?(?:->|→|=>|至|到|变为|变更为|更新为|升级为|升级到|vs\\.?|versus|\\/)\\s?([0-9a-f]{7,64})\\b`,
    'gi',
  );
  const sameHarnessNegPrefixEnPattern =
    /(?:^|[^A-Za-z0-9])(?:(?:not|non|no|neither|different|never|without)(?:[-\s_]{1,2}(?:the|a|an|strictly|truly|fully|exact|exactly|completely|entirely|necessarily|under|with|in|on|using|use|run|running|share|sharing|have|having)){0,3}|(?:(?:do|does|did|can|could|may|might|will|would|shall|should|is|are|was|were|has|have|had)\snot|(?:don|doesn|didn|couldn|won|wouldn|shouldn|isn|aren|wasn|weren|hasn|haven|hadn)'t|can't|cannot|failed\sto)\s(?:(?:be|been|have|use|used|using|run|ran|running|rerun|re-run|share|shared|sharing|keep|kept|keeping|under|with|in|on|the|a|an|strictly|fully|exact|exactly)\s){0,4})[-\s_]{0,2}$/i;
  const sameHarnessPrescriptivePrefixEnPattern =
    /(?:^|[^A-Za-z0-9])(?:must|should|need(?:s)?\sto|require(?:s|d)?(?:\sto)?|ought\sto|please|to\s(?:confirm|verify|validate|attribute|re-?test|re-?run))\s(?:(?:be|re-?test(?:ed|ing)?|re-?run(?:ning)?|re-?measure(?:d|ing)?|re-?benchmark(?:ed|ing)?|re-?verif(?:y(?:ing)?|ied)|verif(?:y(?:ing)?|ied)|(?:re-?)?confirm(?:ed|ing)?|validate(?:d|ing)?|measure(?:d|ing)?|benchmark(?:ed|ing)?|compare(?:d|ing)?|test(?:ed|ing)?|run(?:ning)?|use[ds]?|using|check(?:ed|ing)?|under|with|in|on|via|through|the|a|an)\s){0,5}$/i;
  const sameHarnessBlockedPrefixZhPattern =
    /(?:非|并非(?:在|使用|采用|用|于)?|不是(?:在|使用|采用|用|于)?|不属(?:于)?|不算|不构成|(?:不|未|并未|没有|没)(?:在|使用|采用|用|于)?|无|须(?:在|使用|采用|用|于)?|需(?:在|使用|采用|用|于)?|应(?:在|当|该|使用|采用|用|于)(?:在|使用|采用|用|于)?|待在|有待(?:在|于)?|请(?:在|使用|采用|用)?|必须(?:在|使用|采用|用)?|需要(?:在|使用|采用|用)?|建议(?:在|使用|采用|用)?)(?:\s?(?:严格|完全|尽|真正)(?:\s?的)?)?\s?$/;
  const sameHarnessZeroDiffNegPrefixPattern =
    /(?:(?:^|[^A-Za-z0-9])(?:not|non)\s$|(?:非|并非|不是)\s?$)/i;
  const sameHarnessPredNegPrefixPattern =
    /(?:(?:^|[^A-Za-z0-9])(?:must|should|need(?:s)?\sto|require(?:s|d)?\sto)\s(?:keep|maintain|ensure|preserve)\s(?:the\s)?$|(?:非|并非|不是|须(?:保证|确保|保持|维持)|需(?:保证|确保|保持|维持)|应(?:保证|确保|保持|维持))\s?$)/i;
  const sameHarnessEnAdjPattern =
    /(?<![A-Za-z0-9])(?:unchanged|unmodified|identical|same|matching|matched|consistent|aligned|equivalent)[-\s_]{1,2}(?:(?:qa|playtest)[-\s_]{1,2})?(?:(?<![A-Za-z0-9])harness(?![A-Za-z0-9])(?:[-\s_]{1,2}(?:tree[-\s_]{1,2})?hash)?|qa[-_]?harness(?:[-_]?tree[-_]?hash)?\b)/gi;
  const explicitUnchangedEnAdjPattern =
    /(?<![A-Za-z0-9])(?:unchanged|unmodified)[-\s_]{1,2}(?:(?:qa|playtest)[-\s_]{1,2})?(?:(?<![A-Za-z0-9])harness(?![A-Za-z0-9])|qa[-_]?harness(?:[-_]?tree[-_]?hash)?\b)/gi;
  const sameHarnessEnZeroDiffPattern =
    /(?<![A-Za-z0-9.])(?:zero|no|without(?:\sany)?|0)[-\s_]{1,2}(?:(?:(?:qa|playtest)[-\s_]{1,2})?(?:(?<![A-Za-z0-9])harness(?![A-Za-z0-9])|qa[-_]?harness(?:[-_]?tree[-_]?hash)?\b)[-\s_]{1,2}(?:diffs?|differences?|changes?|drift|deltas?|modifications?|updates?|mismatch(?:es)?|divergence)\b|(?:diffs?|differences?|changes?|drift|deltas?|modifications?)\s(?:in|to|on|for|across|between)\s(?:the\s)?(?:(?:qa|playtest)[-\s_]{1,2})?(?:(?<![A-Za-z0-9])harness(?![A-Za-z0-9])|qa[-_]?harness(?:[-_]?tree[-_]?hash)?\b))/gi;
  const explicitUnchangedEnZeroDiffPattern =
    /(?<![A-Za-z0-9.])(?:zero|no|without(?:\sany)?|0)[-\s_]{1,2}(?:(?:qa|playtest)[-\s_]{1,2})?(?:(?<![A-Za-z0-9])harness(?![A-Za-z0-9])|qa[-_]?harness(?:[-_]?tree[-_]?hash)?\b)[-\s_]{1,2}(?:diffs?|differences?|changes?|drift|deltas?|modifications?|updates?)\b/gi;
  const enHarnessCopulaSource =
    '(?:\\s(?:(?:is|are|was|were)(?:\\s(?:still|kept))?|(?:still\\s)?(?:remains?|remained|stays?|stayed|kept)|still|(?:has|have|had)\\s(?:remained|stayed|kept|been(?:\\s(?:kept|still))?)))?';
  const sameHarnessEnPredPattern = new RegExp(
    `${qaHarnessSubjectSource}(?:[-\\s_]{1,2}(?:(?:tree[-\\s_]{1,2})?hash|version))?${enHarnessCopulaSource}[-\\s_]{1,2}(?:unchanged|identical|the\\ssame|matched|matches|aligned|consistent|unmodified|intact|zero[-\\s_]{1,2}diff|no[-\\s_]{1,2}diff)\\b`,
    'gi',
  );
  const explicitUnchangedEnPredPattern = new RegExp(
    `${qaHarnessSubjectSource}(?:[-\\s_]{1,2}(?:(?:tree[-\\s_]{1,2})?hash|version))?${enHarnessCopulaSource}[-\\s_]{1,2}(?:unchanged|unmodified|zero[-\\s_]{1,2}diff|no[-\\s_]{1,2}diff)\\b`,
    'gi',
  );
  const sameHarnessZhAdjPattern = new RegExp(
    `(?:相同(?:的)?|同一|同样(?:的)?|一致(?:的)?|未变(?:的)?|未变更(?:的)?|未变化(?:的)?|无变化(?:的)?|无差异(?:的)?|(?<!相)同)\\s?${qaHarnessSubjectSource}`,
    'gi',
  );
  const sameHarnessZhZeroDiffPattern =
    /(?:零|无|没有|未(?:发生|出现|存在)?|并无|不存在)\s?(?:任何\s?)?(?:(?:qa|playtest)\s?)?(?:qa[-_]?harness(?:[-_]?tree[-_]?hash)?\b|(?<![A-Za-z0-9])harness(?![A-Za-z0-9])|(?:试玩|测试|评测|压测)\s?框架|qa\s?框架)\s?(?:差异|变动|变化|变更|改动|漂移|不同|不一致|diff\b)/gi;
  const explicitUnchangedZhZeroDiffPattern =
    /(?:零|无|没有|未(?:发生|出现|存在)?|并无|不存在)\s?(?:任何\s?)?(?:(?:qa|playtest)\s?)?(?:qa[-_]?harness(?:[-_]?tree[-_]?hash)?\b|(?<![A-Za-z0-9])harness(?![A-Za-z0-9])|(?:试玩|测试|评测|压测)\s?框架|qa\s?框架)\s?(?:差异|变动|变化|变更|改动|漂移|diff\b)/gi;
  const zhHarnessAspectSource =
    '(?:仍(?:然)?|依然|一直|始终)?\\s?(?:保持|维持)?\\s?(?:完全|严格)?';
  const sameHarnessZhPredPattern = new RegExp(
    `${qaHarnessSubjectSource}\\s?(?:(?:hash|版本)\\s?)?${zhHarnessAspectSource}(?:一致|相同|对齐|匹配|未变|不变|未变更|未变化|未改动|未修改|无变化|无变更|无变动|无改动|无差异|没有变化|没有差异|零差异|zero[-\\s_]{1,2}diff|no[-\\s_]{1,2}diff)`,
    'gi',
  );
  const explicitUnchangedZhPredPattern = new RegExp(
    `${qaHarnessSubjectSource}\\s?(?:(?:hash|版本)\\s?)?${zhHarnessAspectSource}(?:未变|不变|未变更|未变化|未改动|未修改|无变化|无变更|无变动|无改动|无差异|没有变化|没有差异|零差异|zero[-\\s_]{1,2}diff|no[-\\s_]{1,2}diff)`,
    'gi',
  );
  const isBlockedSameHarnessAdjPrefix = (prefix: string): boolean =>
    sameHarnessNegPrefixEnPattern.test(prefix) ||
    sameHarnessPrescriptivePrefixEnPattern.test(prefix) ||
    sameHarnessBlockedPrefixZhPattern.test(prefix);
  const hasSameHarnessClaimText = (text: string): boolean => {
    const norm = normalizeSpaceRuns(text);
    return (
      matchWithPrefixGuard(norm, sameHarnessEnAdjPattern, isBlockedSameHarnessAdjPrefix) ||
      matchWithPrefixGuard(norm, sameHarnessEnZeroDiffPattern, (prefix) =>
        sameHarnessZeroDiffNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, sameHarnessEnPredPattern, (prefix) =>
        sameHarnessPredNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, sameHarnessZhAdjPattern, (prefix) =>
        sameHarnessBlockedPrefixZhPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, sameHarnessZhZeroDiffPattern, (prefix) =>
        sameHarnessZeroDiffNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, sameHarnessZhPredPattern, (prefix) =>
        sameHarnessPredNegPrefixPattern.test(prefix),
      )
    );
  };
  const hasExplicitUnchangedHarnessClaimText = (text: string): boolean => {
    const norm = normalizeSpaceRuns(text);
    return (
      matchWithPrefixGuard(norm, explicitUnchangedEnAdjPattern, isBlockedSameHarnessAdjPrefix) ||
      matchWithPrefixGuard(norm, explicitUnchangedEnZeroDiffPattern, (prefix) =>
        sameHarnessZeroDiffNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, explicitUnchangedEnPredPattern, (prefix) =>
        sameHarnessPredNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, explicitUnchangedZhZeroDiffPattern, (prefix) =>
        sameHarnessZeroDiffNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, explicitUnchangedZhPredPattern, (prefix) =>
        sameHarnessPredNegPrefixPattern.test(prefix),
      )
    );
  };
  const intraRunOnlyScopePattern =
    /(?:本轮\s*\d+\s*轮|同批\s*\d+\s*轮|\bintra[- ]run\b|\bwithin\s+this\s+(?:run|batch)\b)/i;
  const hasQaHarnessDiffText = (text: string): boolean => {
    const norm = normalizeSpaceRuns(text);
    if (
      matchWithPrefixGuard(
        norm,
        qaHarnessDiffForwardPattern,
        (prefix) =>
          qaHarnessDiffForwardNegPrefixZhPattern.test(prefix) ||
          qaHarnessDiffForwardNegPrefixEnPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(
        norm,
        qaHarnessDiffReversePattern,
        (prefix) =>
          qaHarnessDiffReverseNegPrefixZhPattern.test(prefix) ||
          qaHarnessDiffReverseNegPrefixEnPattern.test(prefix),
      )
    ) {
      return true;
    }
    for (const tm of norm.matchAll(qaHarnessHashTransitionPattern)) {
      if (tm[1]!.toLowerCase() !== tm[2]!.toLowerCase()) {
        return true;
      }
    }
    const seenHashes = new Set<string>();
    for (const hm of norm.matchAll(qaHarnessHashValuePattern)) {
      seenHashes.add(hm[1]!.toLowerCase());
      if (seenHashes.size >= 2) {
        return true;
      }
    }
    return false;
  };
  const comparableFlagPattern = /(?<![A-Za-z0-9_])comparable\s*[:=：＝]\s*(true|false)\b/gi;
  const issuesCountPattern =
    /(?<![A-Za-z0-9_])issues\s*[:=：＝]\s*([-+]?(?:Infinity|NaN|\d+(?:\.\d+)?(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?))\b/gi;
  const healthyPassingZhPattern =
    /(?:通过(?:了)?[^。；;！？!?\n|]{0,28}?(?:门禁|校验|验收|检查)|全绿|全通过|零告警|0\s?告警|无异常|无问题|低方差可直比|可直接对比|可直比|健康稳定|稳定通过)/g;
  const healthyPassingZhNegPrefixPattern = /(?:未|不|非|并非|未能|没有|尚未|并未|切勿|勿|不[能可应得]|无法)$/;
  const healthyPassingEnPattern =
    /\b(?:passed|passing|all[- ]green|healthy|clean spread|zero issues|no issues)\b/gi;
  const healthyPassingEnNegPrefixPattern =
    /(?:^|[^A-Za-z0-9])(?:not|no|never|failed to|un)\s$/i;
  const healthyPassingPassTokenPattern = /\bPASS\b/gi;
  const healthyPassingPassTokenNegPrefixPattern =
    /(?:^|[^A-Za-z0-9])(?:not|non|fail(?:ed)?|un)[-\s]?$/i;
  const hasHealthyPassingClaimText = (text: string): boolean => {
    const norm = normalizeSpaceRuns(text);
    return (
      matchWithPrefixGuard(norm, healthyPassingZhPattern, (prefix) =>
        healthyPassingZhNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, healthyPassingEnPattern, (prefix) =>
        healthyPassingEnNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, healthyPassingPassTokenPattern, (prefix) =>
        healthyPassingPassTokenNegPrefixPattern.test(prefix),
      )
    );
  };
  const incomparableDisclosureZhPattern =
    /(?:不可比|未通过|不通过|未能通过|门禁失败|门禁拦截|门禁拒收|被(?:门禁)?隔离|不混入|排除|剔除|作废|无效|失败|存在\s?(?:\d+\s?项)?(?:差异|问题|告警|不一致))/g;
  const incomparableDisclosureZhNegPrefixPattern = /(?:无|未|没有|非|并非)\s?$/;
  const incomparableDisclosureEnPattern =
    /\b(?:incomparable|not comparable|failed (?:comparability|gate|check)|excluded|isolated|rejected|invalid)\b/gi;
  const incomparableDisclosureEnNegPrefixPattern =
    /(?:^|[^A-Za-z0-9])(?:not|no|never|zero)\s$/i;
  const hasIncomparableDisclosureText = (text: string): boolean => {
    const norm = normalizeSpaceRuns(text);
    return (
      matchWithPrefixGuard(norm, incomparableDisclosureZhPattern, (prefix) =>
        incomparableDisclosureZhNegPrefixPattern.test(prefix),
      ) ||
      matchWithPrefixGuard(norm, incomparableDisclosureEnPattern, (prefix) =>
        incomparableDisclosureEnNegPrefixPattern.test(prefix),
      )
    );
  };
  const hwHistoricalSubjectPattern =
    /(?:历史|旧版|早期|更早|此前|上[一]?版|基线|\bhistorical\b|\bprevious\b|\bprior\b|\blegacy\b|\bold\s(?:build|version)\b|\bbaseline\b|(?<![A-Za-z0-9_.])(?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,40}(?![A-Za-z0-9_]))/gi;
  const hwCurrentSubjectPattern =
    /(?:本轮|本次|当前(?:版本?)?|新版本?|本版本?|本提交|\bcurrent(?:\s(?:run|build|version|commit))?\b|\bthis\s(?:run|build|version|commit)\b|\bnew\s(?:build|version|commit)\b)/gi;
  const hwCurrentBaselinePrefixPattern =
    /(?:(?:本轮|本次|当前|本提交|本版本?|新版本?|(?:^|[\s（(，,：:])新)(?:\s?(?:实测|压测|版本|的))?\s?$|(?:^|[^A-Za-z0-9])(?:this|current|new)(?:[-\s](?:run|build|version|commit)(?:'s)?)?\s$)/i;
  const hwCurrentCommitPrefixPattern =
    /(?:(?:本提交|当前提交|本次提交|本版本?|当前版本?|新版本?|本轮|本次)(?:\s?(?:提交|版本|构建|基线|commit|build|version|baseline))?(?:\s?[:=：＝@#（(])?\s?$|(?:^|[^A-Za-z0-9])(?:this|current|new)\s(?:commit|build|version|run|rev|revision|baseline)(?:\s?[:=@#(])?\s?$)/i;
  const hwCurrentNegPrefixPattern =
    /(?:(?:(?:并)?不代表|非|并非|不是|不等于|不同于|不属(?:于)?|不反映|不对应)\s?$|(?:^|[^A-Za-z0-9])(?:not(?:\s(?:representing|reflecting|for|from|of))?(?:\s(?:the|a|an))?\s|non[-\s])$)/i;
  const findFirstUnblockedMatchStart = (
    text: string,
    pattern: RegExp,
    isBlockedPrefix: (prefix: string, match: RegExpExecArray) => boolean,
    prefixWindow = 64,
  ): number => {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      const start = m.index;
      const prefix = text.slice(Math.max(0, start - prefixWindow), start);
      if (!isBlockedPrefix(prefix, m)) {
        return start;
      }
      if (m[0].length === 0) {
        pattern.lastIndex += 1;
      }
    }
    return -1;
  };
  const trailingHwSubclauseDelimPattern = /(?:[，,：:]|——|—|→|->)/;
  const trailingHwConjunctionPattern =
    /(?:(?:\s*(?:但是|然而|而且|不过|可是|并且|同时|另外|反观|至于|但|而|却|且))|(?:(?:^|\s)(?:while|whereas|whilst|although|though|however|meanwhile|but|yet|and|so|then)))\s*$/i;
  const stripTrailingHwConjunctions = (text: string): string => {
    let cur = text.trimEnd();
    while (cur.length > 0) {
      const next = cur.replace(trailingHwConjunctionPattern, '').trimEnd();
      if (next.length === cur.length) {
        break;
      }
      cur = next;
    }
    return cur;
  };
  const hwOtherMetricTokenPattern =
    /(?:spreadRatio|highVarianceWarning|\b(?:comparable|issues)\s*[:=：＝]|\b(?:combatFrameWorkMs|simActiveCombatFrameWorkMs|frameWorkMs|rafDtMs|combatRafDtMs|effectiveFps|combatEffectiveFps|wallDurationMs|longTaskCount|qaHarnessTreeHash)\b|\b(?:p50|p95|p99|avg|min|max|median|fps)\s*[:=：＝≈~～为]\s*[-+]?(?:\d|\.\d)|\d+(?:\.\d+)?\s*(?:[%％]|ms\b|fps\b))/i;
  const hwComparativeClausePattern =
    /(?:(?<!比)较(?!小|大|低|高|稳|好|差|少|多|长|短|快|慢|轻|重|为)|相比|对比|比起|对照|相较|(?<!可|占|配|噪|宽|高|长|价|百分)比(?!例|率|值|如|分|性|特|较(?:小|大|低|高|稳|好|差|少|多|长|短|快|慢|轻|重|为))|相对(?!较?[小大低高稳好差少多长短快慢轻重])|优于|高于|低于|领先|超越|与\s*(?:(?=[0-9]{0,39}[a-f])(?=[a-f]{0,39}[0-9])[0-9a-f]{7,40}\b|上[一]?版|旧版|历史|基线)|\bvs\.?\b|\bversus\b|\bagainst\b|\brelative\s+to\b|\bcompared\s+(?:to|with)\b|\b(?:down|up|drop(?:ped|s)?|decreas(?:ed|es|ing)|increas(?:ed|es|ing)|reduc(?:ed|es|ing)|improv(?:ed|es|ing)|chang(?:ed|es|ing)|shift(?:ed|s)?|lower(?:ed)?|higher|faster|slower|better|worse)\s+(?:over|from|than)\s+(?:the\s+)?(?:(?=[0-9]{0,39}[a-f])(?=[a-f]{0,39}[0-9])[0-9a-f]{7,40}\b|baseline\b|previous\b|prior\b|legacy\b|old\b|historical\b)|\b(?:smaller|larger|less|more)\s+than\s+(?:the\s+)?(?:(?=[0-9]{0,39}[a-f])(?=[a-f]{0,39}[0-9])[0-9a-f]{7,40}\b|baseline\b|previous\b|prior\b|legacy\b|old\b|historical\b)|\bover\s+(?:the\s+)?(?:(?=[0-9]{0,39}[a-f])(?=[a-f]{0,39}[0-9])[0-9a-f]{7,40}\b|baseline\b|previous\b|prior\b|legacy\b|old\b|historical\b))/i;
  const findLastUnblockedMatchEnd = (
    text: string,
    pattern: RegExp,
    isBlockedPrefix: (prefix: string, match: RegExpExecArray) => boolean,
    prefixWindow = 64,
  ): number => {
    pattern.lastIndex = 0;
    let lastEnd = -1;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      const start = m.index;
      const prefix = text.slice(Math.max(0, start - prefixWindow), start);
      if (!isBlockedPrefix(prefix, m)) {
        lastEnd = start + m[0].length;
      }
      if (m[0].length === 0) {
        pattern.lastIndex += 1;
      }
    }
    return lastEnd;
  };
  const collectUnblockedMatchEnds = (
    text: string,
    pattern: RegExp,
    isBlockedPrefix: (prefix: string, match: RegExpExecArray) => boolean,
    prefixWindow = 64,
  ): number[] => {
    pattern.lastIndex = 0;
    const ends: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      const start = m.index;
      const prefix = text.slice(Math.max(0, start - prefixWindow), start);
      if (!isBlockedPrefix(prefix, m)) {
        ends.push(start + m[0].length);
      }
      if (m[0].length === 0) {
        pattern.lastIndex += 1;
      }
    }
    return ends;
  };
  const upperBoundNumber = (sortedValues: readonly number[], target: number): number => {
    let lo = 0;
    let hi = sortedValues.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sortedValues[mid]! <= target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  };
  const findFirstInRange = <T extends { readonly start: number; readonly end: number }>(
    sortedItems: readonly T[],
    rangeStart: number,
    rangeEnd: number,
  ): T | undefined => {
    const idx = lowerBoundByStart(sortedItems, rangeStart);
    if (idx < sortedItems.length) {
      const item = sortedItems[idx]!;
      if (item.end <= rangeEnd) {
        return item;
      }
    }
    return undefined;
  };
  const normalizeSpaceRunsWithMap = (
    text: string,
  ): { readonly norm: string; readonly origToNorm: Int32Array } => {
    const len = text.length;
    const origToNorm = new Int32Array(len + 1);
    const parts: string[] = [];
    let normLen = 0;
    let i = 0;
    while (i < len) {
      const ch = text[i]!;
      if (
        ch === ' ' ||
        ch === '\t' ||
        ch === '\n' ||
        ch === '\r' ||
        ch === '\u00a0' ||
        /\s/.test(ch)
      ) {
        const runStart = i;
        let hasNewline = ch === '\n';
        i += 1;
        while (i < len) {
          const nextCh = text[i]!;
          if (
            nextCh === ' ' ||
            nextCh === '\t' ||
            nextCh === '\n' ||
            nextCh === '\r' ||
            nextCh === '\u00a0' ||
            /\s/.test(nextCh)
          ) {
            if (nextCh === '\n') {
              hasNewline = true;
            }
            i += 1;
          } else {
            break;
          }
        }
        for (let k = runStart; k < i; k += 1) {
          origToNorm[k] = normLen;
        }
        parts.push(hasNewline ? '\n' : ' ');
        normLen += 1;
      } else {
        const runStart = i;
        i += 1;
        while (i < len) {
          const nextCh = text[i]!;
          if (
            nextCh === ' ' ||
            nextCh === '\t' ||
            nextCh === '\n' ||
            nextCh === '\r' ||
            nextCh === '\u00a0' ||
            /\s/.test(nextCh)
          ) {
            break;
          }
          i += 1;
        }
        for (let k = runStart; k < i; k += 1) {
          origToNorm[k] = normLen + (k - runStart);
        }
        parts.push(text.slice(runStart, i));
        normLen += i - runStart;
      }
    }
    origToNorm[len] = normLen;
    return { norm: parts.join(''), origToNorm };
  };
  const isBlockedHwHistPrefix = (prefix: string, m: RegExpExecArray): boolean => {
    const matched = m[0];
    if (matched === '基线' || matched.toLowerCase() === 'baseline') {
      return hwCurrentBaselinePrefixPattern.test(prefix);
    }
    if (/^[0-9a-f]{7,40}$/i.test(matched)) {
      return hwCurrentCommitPrefixPattern.test(prefix);
    }
    return false;
  };
  const isBlockedHwCurPrefix = (prefix: string): boolean => hwCurrentNegPrefixPattern.test(prefix);
  const classifyHwSubject = (text: string): 'historical' | 'current' | null => {
    const norm = normalizeSpaceRuns(text);
    const lastHist = findLastUnblockedMatchEnd(
      norm,
      hwHistoricalSubjectPattern,
      isBlockedHwHistPrefix,
    );
    const lastCur = findLastUnblockedMatchEnd(
      norm,
      hwCurrentSubjectPattern,
      isBlockedHwCurPrefix,
    );
    if (lastHist === -1 && lastCur === -1) {
      return null;
    }
    return lastHist > lastCur ? 'historical' : 'current';
  };
  const leadingHwDelimOrNotePattern = /^(?:[\s,，:：—]+|(?:另?注|备注|说明|note)\s*[:：]\s*)/i;
  const hwEmptyOrPunctTrailPattern = /^[\s,，:：—]*$/;
  const hwNoteLabelPrefixPattern = /^(?:另?注|备注|说明|note)/i;
  const peelMetaParensAndNotes = (raw: string): string => {
    const s = normalizeSpaceRuns(raw).trim();
    if (s.length === 0) {
      return '';
    }
    const len = s.length;
    const matchClose = new Int32Array(len);
    const matchOpen = new Int32Array(len);
    matchClose.fill(-1);
    matchOpen.fill(-1);
    const openStack: number[] = [];
    for (let i = 0; i < len; i += 1) {
      const ch = s[i]!;
      if (ch === '(' || ch === '（') {
        openStack.push(i);
      } else if ((ch === ')' || ch === '）') && openStack.length > 0) {
        const openIdx = openStack.pop()!;
        matchClose[openIdx] = i;
        matchOpen[i] = openIdx;
      }
    }
    let left = 0;
    let right = len;
    let failedNoteLeft = -1;
    const maxIters = len;
    for (let iter = 0; iter < maxIters && left < right; iter += 1) {
      let changed = false;
      while (left < right) {
        const ch = s[left]!;
        if (
          ch === ' ' ||
          ch === '\n' ||
          ch === ',' ||
          ch === '，' ||
          ch === ':' ||
          ch === '：' ||
          ch === '—'
        ) {
          left += 1;
          changed = true;
        } else {
          break;
        }
      }
      while (right > left) {
        const ch = s[right - 1]!;
        if (
          ch === ' ' ||
          ch === '\n' ||
          ch === '。' ||
          ch === '；' ||
          ch === ';' ||
          ch === '！' ||
          ch === '!' ||
          ch === '？' ||
          ch === '?' ||
          ch === '.' ||
          ch === ',' ||
          ch === '，' ||
          ch === ':' ||
          ch === '：' ||
          ch === '—'
        ) {
          right -= 1;
          changed = true;
        } else {
          break;
        }
      }
      if (left >= right) {
        break;
      }
      const firstCh = s[left]!;
      const lastCh = s[right - 1]!;
      // Unwrap outer matching paren pair enclosing the entire remaining slice
      if ((firstCh === '(' || firstCh === '（') && matchClose[left]! === right - 1) {
        left += 1;
        right -= 1;
        changed = true;
        continue;
      }
      // Peel unmatched leading '(' / '（'
      if (
        (firstCh === '(' || firstCh === '（') &&
        (matchClose[left]! === -1 || matchClose[left]! >= right)
      ) {
        left += 1;
        changed = true;
        continue;
      }
      // Peel unmatched trailing ')' / '）'
      if (
        (lastCh === ')' || lastCh === '）') &&
        (matchOpen[right - 1]! === -1 || matchOpen[right - 1]! < left)
      ) {
        right -= 1;
        changed = true;
        continue;
      }
      // Peel leading note label with optional short meta-parens before colon, e.g. 注： / 注(n=3)(a=1)： / note(n=3):
      if (left !== failedNoteLeft) {
        const headChunk = s.slice(left, Math.min(right, left + 8));
        const labelMatch = hwNoteLabelPrefixPattern.exec(headChunk);
        if (labelMatch !== null) {
          let pos = left + labelMatch[0].length;
          while (pos < right && s[pos] === ' ') {
            pos += 1;
          }
          while (pos < right && (s[pos] === '(' || s[pos] === '（')) {
            const metaClose = matchClose[pos]!;
            if (metaClose === -1 || metaClose >= right) {
              break;
            }
            const metaInner = s.slice(pos + 1, metaClose);
            if (
              classifyHwSubject(metaInner) !== null ||
              hwComparativeClausePattern.test(stripDisclaimerOnlyCompare(metaInner))
            ) {
              break;
            }
            pos = metaClose + 1;
            while (pos < right && s[pos] === ' ') {
              pos += 1;
            }
          }
          if (pos < right && (s[pos] === ':' || s[pos] === '：')) {
            left = pos + 1;
            changed = true;
            continue;
          }
          failedNoteLeft = left;
        }
      }
      // Peel leading balanced meta-paren without stripping historical/current subject itself
      if (firstCh === '(' || firstCh === '（') {
        const closeIdx = matchClose[left]!;
        if (closeIdx !== -1 && closeIdx < right - 1) {
          const metaInner = s.slice(left + 1, closeIdx);
          if (
            classifyHwSubject(metaInner) === null &&
            !hwComparativeClausePattern.test(stripDisclaimerOnlyCompare(metaInner))
          ) {
            left = closeIdx + 1;
            changed = true;
            continue;
          }
        }
      }
      // Peel trailing balanced meta-paren without stripping historical/current subject itself
      if (lastCh === ')' || lastCh === '）') {
        const openIdx = matchOpen[right - 1]!;
        if (openIdx > left) {
          const metaInner = s.slice(openIdx + 1, right - 1);
          if (
            classifyHwSubject(metaInner) === null &&
            !hwComparativeClausePattern.test(stripDisclaimerOnlyCompare(metaInner))
          ) {
            right = openIdx;
            changed = true;
            continue;
          }
        }
      }
      if (!changed) {
        break;
      }
    }
    return left < right ? s.slice(left, right).trim() : '';
  };
  const extractParenLeadingSubclause = (inner: string): string => {
    const len = inner.length;
    if (len === 0) {
      return '';
    }
    const matchClose = new Int32Array(len);
    matchClose.fill(-1);
    const openStack: number[] = [];
    for (let i = 0; i < len; i += 1) {
      const ch = inner[i]!;
      if (ch === '(' || ch === '（') {
        openStack.push(i);
      } else if ((ch === ')' || ch === '）') && openStack.length > 0) {
        matchClose[openStack.pop()!] = i;
      }
    }
    let idx = 0;
    while (idx < len) {
      const ch = inner[idx]!;
      if (ch === '(' || ch === '（') {
        const closeIdx = matchClose[idx]!;
        if (closeIdx !== -1) {
          idx = closeIdx + 1;
          continue;
        }
        // Unmatched leading '(' — descend instead of treating the entire tail as nested
        idx += 1;
        continue;
      }
      if (
        ch === '，' ||
        ch === ',' ||
        ch === '；' ||
        ch === ';' ||
        ch === '。' ||
        ch === '！' ||
        ch === '!' ||
        ch === '？' ||
        ch === '?'
      ) {
        return inner.slice(0, idx);
      }
      if (ch === '.' && (idx + 1 >= len || /[\s)）]/.test(inner[idx + 1]!))) {
        return inner.slice(0, idx);
      }
      idx += 1;
    }
    return inner;
  };
  const pureCurrentAttributionZhPattern =
    /^(?:(?:该|此|上述|该项|此项|本项)?(?:高方差|告警|状态|字段|标记|数值|数据|结果|指标|记录)\s?)?(?:(?:(?:均|都|皆|全|亦|也)(?:仅|只)?|(?:仅|只))(?:限(?:于)?|针对|指|见于|属于?|为|系|乃|出自|源自|来自|源于|适用于?|仅限|只限|仅为|只为)?|(?:限(?:于)?|针对|指|见于|属于?|为|系|乃|出自|源自|来自|源于|适用于?|仅限|只限|仅为|只为))?\s?(?:本轮|本次|当前(?:版本?)?|新版本?|本版本?|本提交)(?:\s?(?:@|#)?(?:[0-9a-f]{7,40}|v\d+(?:\.\d+){0,3}))?(?:\s?(?:的)?(?:实测|压测|采样|复测|版本|构建|基线|记录|数据|数值|结果|指标|告警|状态|口径))?(?:\s?(?:@|#)?(?:[0-9a-f]{7,40}|v\d+(?:\.\d+){0,3}))?(?:\s?(?:仅此|如此|而已|罢了|限定|生效|适用))?$/i;
  const pureCurrentAttributionEnPattern =
    /^(?:(?:(?:this|that|the) (?:warning|flag|field|status|value|number|metric|figure|result|data)|this|that|it) )?(?:(?:only|solely|strictly|just|for|from|in|of|is|was|are|were|applies? to|limited to) ){0,3}(?:the )?(?:current|this|new)(?: (?:run|runs|build|version|commit|baseline|record|records|data|value|values|number|numbers|metric|metrics|figure|figures|warning|warnings|status|result|results|only|(?:@|#)?[0-9a-f]{7,40}|(?:@|#)?v\d+(?:\.\d+){0,3})){0,4}(?: only)?$/i;
  const skipLeadingHwDelimOrNote = (raw: string): string => {
    let cur = raw;
    while (cur.length > 0) {
      const skipMatch = leadingHwDelimOrNotePattern.exec(cur);
      if (skipMatch === null || skipMatch[0].length === 0) {
        break;
      }
      cur = cur.slice(skipMatch[0].length);
    }
    return cur;
  };
  const isPureCurrentAttributionClause = (raw: string): boolean => {
    const cleaned = peelMetaParensAndNotes(raw);
    if (
      cleaned.length === 0 ||
      findLastUnblockedMatchEnd(cleaned, hwCurrentSubjectPattern, isBlockedHwCurPrefix) === -1
    ) {
      return false;
    }
    return (
      pureCurrentAttributionZhPattern.test(cleaned) ||
      pureCurrentAttributionEnPattern.test(cleaned)
    );
  };
  interface PrecomputedHwSubjectIndex {
    readonly norm: string;
    readonly origToNorm: Int32Array;
    readonly histEnds: readonly number[];
    readonly curEnds: readonly number[];
  }
  const buildHwSubjectIndex = (text: string): PrecomputedHwSubjectIndex => {
    const { norm, origToNorm } = normalizeSpaceRunsWithMap(text);
    const histEnds = collectUnblockedMatchEnds(
      norm,
      hwHistoricalSubjectPattern,
      isBlockedHwHistPrefix,
    );
    const curEnds = collectUnblockedMatchEnds(
      norm,
      hwCurrentSubjectPattern,
      isBlockedHwCurPrefix,
    );
    return { norm, origToNorm, histEnds, curEnds };
  };
  const classifyHwSubjectPrefix = (
    index: PrecomputedHwSubjectIndex,
    origEnd: number,
  ): 'historical' | 'current' | null => {
    if (origEnd <= 0) {
      return null;
    }
    const clampedOrigEnd =
      origEnd >= index.origToNorm.length ? index.origToNorm.length - 1 : origEnd;
    const normEnd = index.origToNorm[clampedOrigEnd]!;
    const histIdx = upperBoundNumber(index.histEnds, normEnd);
    let lastHist = histIdx > 0 ? index.histEnds[histIdx - 1]! : -1;
    const curIdx = upperBoundNumber(index.curEnds, normEnd);
    let lastCur = curIdx > 0 ? index.curEnds[curIdx - 1]! : -1;
    if (normEnd > 0 && normEnd < index.norm.length) {
      const prevCh = index.norm[normEnd - 1]!;
      const nextCh = index.norm[normEnd]!;
      const boundarySensitive =
        ((prevCh === ' ' || prevCh === '\n') &&
          /^(?:run|build|version|commit)\b/i.test(index.norm.slice(normEnd, normEnd + 8))) ||
        ((nextCh === ' ' || nextCh === '\n') &&
          /^(?:run|build|version|commit)\b/i.test(index.norm.slice(normEnd + 1, normEnd + 9))) ||
        (/[A-Za-z0-9_]/.test(prevCh) && /[A-Za-z0-9_]/.test(nextCh)) ||
        ((prevCh === '前' || prevCh === '新' || prevCh === '本' || prevCh === '版') &&
          (nextCh === '版' || nextCh === '本'));
      if (boundarySensitive) {
        const tailStart = Math.max(0, normEnd - 120);
        const tailSlice = index.norm.slice(tailStart, normEnd);
        const tailHist = findLastUnblockedMatchEnd(
          tailSlice,
          hwHistoricalSubjectPattern,
          isBlockedHwHistPrefix,
        );
        if (tailHist !== -1) {
          const absHist = tailStart + tailHist;
          if (absHist >= normEnd - 1 && absHist > lastHist) {
            lastHist = absHist;
          }
        }
        const tailCur = findLastUnblockedMatchEnd(
          tailSlice,
          hwCurrentSubjectPattern,
          isBlockedHwCurPrefix,
        );
        if (tailCur !== -1) {
          const absCur = tailStart + tailCur;
          if (absCur >= normEnd - 1 && absCur > lastCur) {
            lastCur = absCur;
          }
        }
      }
    }
    if (lastHist === -1 && lastCur === -1) {
      return null;
    }
    return lastHist > lastCur ? 'historical' : 'current';
  };
  const buildTopLevelParenPrefixIndex = (
    text: string,
  ): {
    readonly origToTop: Int32Array;
    readonly subjectIndex: PrecomputedHwSubjectIndex;
  } => {
    const len = text.length;
    const matchClose = buildMatchedParenCloseIndices(text);
    const origToTop = new Int32Array(len + 1);
    const parts: string[] = [];
    let topLen = 0;
    let chunkStart = 0;
    let idx = 0;
    while (idx < len) {
      const closeIdx = matchClose[idx]!;
      if (closeIdx !== -1) {
        if (idx > chunkStart) {
          parts.push(text.slice(chunkStart, idx));
        }
        for (let k = idx; k <= closeIdx; k += 1) {
          origToTop[k] = topLen;
        }
        parts.push(' ');
        topLen += 1;
        idx = closeIdx + 1;
        chunkStart = idx;
        continue;
      }
      const ch = text[idx]!;
      if (ch === '(' || ch === '（') {
        if (idx > chunkStart) {
          parts.push(text.slice(chunkStart, idx));
        }
        for (let k = idx; k <= len; k += 1) {
          origToTop[k] = topLen;
        }
        return {
          origToTop,
          subjectIndex: buildHwSubjectIndex(parts.join('')),
        };
      }
      origToTop[idx] = topLen;
      topLen += 1;
      idx += 1;
    }
    if (len > chunkStart) {
      parts.push(text.slice(chunkStart, len));
    }
    origToTop[len] = topLen;
    return {
      origToTop,
      subjectIndex: buildHwSubjectIndex(parts.join('')),
    };
  };
  let enforceMethodologyConsistency = true;
  if (validOptions?.enforceMethodologyConsistency !== undefined) {
    if (typeof validOptions.enforceMethodologyConsistency !== 'boolean') {
      errors.push(
        `Invalid enforceMethodologyConsistency option (${formatSafeValue(validOptions.enforceMethodologyConsistency)}): expected boolean`,
      );
    } else {
      enforceMethodologyConsistency = validOptions.enforceMethodologyConsistency;
    }
  }
  let maxCitedSpreadPct: number | null = null;
  let spreadCitationCount = 0;

  type SpreadCitationKind = 'p50' | 'p95' | 'p99';

  interface ParsedSpreadCitation {
    readonly start: number;
    readonly end: number;
    readonly raw: string;
    readonly pct: number;
    readonly kind: SpreadCitationKind;
    readonly rawPrefix: string;
    readonly metricKey: string;
    readonly thresholdPct: number;
    readonly isHighVariance: boolean;
  }

  interface SpreadCitationCluster {
    start: number;
    end: number;
    readonly metricKeys: Set<string>;
  }

  for (let p = 0; p < scopeUnits.length; p += 1) {
    const plainPara = stripInlineMarkdownFormatting(
      stripMarkdownBlockquotePrefixes(scopeUnits[p]!),
    );
    const hasPipe = plainPara.includes('|');
    const segments = splitDepthAwareSentenceSegments(plainPara);

    const paraHasQaHarnessDiff = enforceMethodologyConsistency && hasQaHarnessDiffText(plainPara);
    if (paraHasQaHarnessDiff) {
      const hasSameRowTableContradiction =
        hasPipe &&
        plainPara
          .split('\n')
          .some(
            (line) =>
              /^\s*\|/.test(line) &&
              (hasSameMethodologyClaimText(line) || hasSameHarnessClaimText(line)) &&
              hasQaHarnessDiffText(line),
          );
      const hasContradictorySameMethodology =
        hasSameRowTableContradiction ||
        segments.some((seg) => {
          const segHasDiff = hasQaHarnessDiffText(seg.text);
          const segHasCrossScope = crossVersionScopePattern.test(seg.text);
          if (hasSameMethodologyClaimText(seg.text) && (segHasDiff || segHasCrossScope)) {
            return true;
          }
          if (hasSameHarnessClaimText(seg.text)) {
            if (segHasDiff || segHasCrossScope) {
              return true;
            }
            if (
              hasExplicitUnchangedHarnessClaimText(seg.text) &&
              !intraRunOnlyScopePattern.test(seg.text)
            ) {
              return true;
            }
          }
          return false;
        });
      if (hasContradictorySameMethodology) {
        errors.push(
          'Contradictory methodology claim: paragraph asserts 同口径 / unchanged QA harness while acknowledging differing qaHarnessTreeHash',
        );
      }
    }

    const paraCitations: ParsedSpreadCitation[] = [];
    let prevSpreadEnd = 0;
    for (const match of plainPara.matchAll(spreadPattern)) {
      const token = extractPrecedingMetricToken(
        plainPara,
        match.index ?? 0,
        match[0].length,
        prevSpreadEnd,
      );
      prevSpreadEnd = token.end;
      const rawVal = Number(match[1]);
      if (!Number.isFinite(rawVal)) {
        errors.push(`Non-finite spreadRatio citation is forbidden in report: "${token.raw}"`);
        continue;
      }
      if (rawVal < 0) {
        errors.push(`Invalid negative spreadRatio citation is forbidden in report: "${token.raw}"`);
        continue;
      }
      const rawPrefix = token.prefix.toLowerCase();
      let kind: SpreadCitationKind;
      let thresholdPct: number;
      if (rawPrefix === 'p95' || rawPrefix === 'simactivep95') {
        kind = 'p95';
        thresholdPct = p95ThresholdPct;
      } else if (rawPrefix === 'p99' || rawPrefix === 'simactivep99') {
        kind = 'p99';
        thresholdPct = p99ThresholdPct;
      } else {
        kind = 'p50';
        thresholdPct = p50ThresholdPct;
      }
      const pct = match[2] !== undefined ? rawVal : rawVal * 100;
      if (!Number.isFinite(pct)) {
        errors.push(`Non-finite spreadRatio citation is forbidden in report: "${token.raw}"`);
        continue;
      }
      const start = token.start;
      const end = token.end;
      const isHighVariance = pct > thresholdPct;
      paraCitations.push({
        start,
        end,
        raw: token.raw,
        pct,
        kind,
        rawPrefix,
        metricKey: `${rawPrefix}spreadratio`,
        thresholdPct,
        isHighVariance,
      });
      if (primaryP50SpreadPrefixes.has(rawPrefix)) {
        spreadCitationCount += 1;
        if (maxCitedSpreadPct === null || pct > maxCitedSpreadPct) {
          maxCitedSpreadPct = pct;
        }
      }
    }

    const hasHighVarCitation = paraCitations.some((c) => c.isHighVariance);

    let hwClauseDelims: Array<{ readonly start: number; readonly end: number }> | null = null;
    const getHwClauseDelims = (): Array<{ readonly start: number; readonly end: number }> => {
      if (hwClauseDelims === null) {
        hwClauseDelims = [];
        for (const dm of plainPara.matchAll(hwClauseDelimPattern)) {
          const dStart = dm.index ?? 0;
          hwClauseDelims.push({ start: dStart, end: dStart + dm[0].length });
        }
      }
      return hwClauseDelims;
    };
    const getHwClauseBounds = (
      spanStart: number,
      spanEnd: number,
    ): { readonly start: number; readonly end: number } => {
      const delims = getHwClauseDelims();
      let cStart = 0;
      const prevDelimIdx = upperBoundByEnd(delims, spanStart);
      if (prevDelimIdx > 0 && delims[prevDelimIdx - 1]!.end > cStart) {
        cStart = delims[prevDelimIdx - 1]!.end;
      }
      let cEnd = plainPara.length;
      const nextDelimIdx = lowerBoundByStart(delims, spanEnd);
      if (nextDelimIdx < delims.length && delims[nextDelimIdx]!.start < cEnd) {
        cEnd = delims[nextDelimIdx]!.start;
      }
      return { start: cStart, end: cEnd };
    };

    // [R96-4a] Flag comparable=false, issues > 0, comparable=true + issues > 0 contradictions, and invalid issues counts.
    const compTrues: Array<{ readonly start: number; readonly end: number; readonly raw: string }> = [];
    const compFalses: Array<{ readonly start: number; readonly end: number; readonly raw: string }> = [];
    const issuesZeros: Array<{ readonly start: number; readonly end: number }> = [];
    const issuesPositives: Array<{ readonly start: number; readonly end: number; readonly raw: string }> =
      [];
    for (const cm of plainPara.matchAll(comparableFlagPattern)) {
      const start = cm.index ?? 0;
      const entry = { start, end: start + cm[0].length, raw: cm[0] };
      if (cm[1]!.toLowerCase() === 'true') {
        compTrues.push(entry);
      } else {
        compFalses.push(entry);
      }
    }
    for (const im of plainPara.matchAll(issuesCountPattern)) {
      const start = im.index ?? 0;
      const end = start + im[0].length;
      const raw = im[0];
      const rawToken = im[1]!;
      const val = Number(rawToken);
      const hasDecimalOrNegExp = /(?:\.|[eE]-)/.test(rawToken);
      if (
        !Number.isFinite(val) ||
        val < 0 ||
        !Number.isSafeInteger(val) ||
        hasDecimalOrNegExp ||
        (val === 0 && !/^[+]?(?:0+(?:\.0+)?|0+[eE][+-]?\d+)$/.test(rawToken))
      ) {
        errors.push(`Invalid issues count citation in report: "${raw}"`);
      } else if (val > 0) {
        issuesPositives.push({ start, end, raw });
      } else {
        issuesZeros.push({ start, end });
      }
    }
    let newlineIndices: number[] | null = null;
    let tableRowByStart: Map<number, boolean> | null = null;
    const getTableRowSpan = (
      start: number,
      end: number,
    ): { readonly start: number; readonly end: number } | null => {
      if (!hasPipe) {
        return null;
      }
      if (newlineIndices === null) {
        newlineIndices = [];
        let nlPos = plainPara.indexOf('\n');
        while (nlPos !== -1) {
          newlineIndices.push(nlPos);
          nlPos = plainPara.indexOf('\n', nlPos + 1);
        }
      }
      const prevNlPos = upperBoundNumber(newlineIndices, start - 1);
      const rowStart = prevNlPos > 0 ? newlineIndices[prevNlPos - 1]! + 1 : 0;
      const nextNlPos = upperBoundNumber(newlineIndices, end - 1);
      const rowEnd =
        nextNlPos < newlineIndices.length ? newlineIndices[nextNlPos]! : plainPara.length;
      if (tableRowByStart === null) {
        tableRowByStart = new Map<number, boolean>();
      }
      let isTableRow = tableRowByStart.get(rowStart);
      if (isTableRow === undefined) {
        const lineEnd =
          prevNlPos < newlineIndices.length ? newlineIndices[prevNlPos]! : plainPara.length;
        isTableRow = false;
        for (let idx = rowStart; idx < lineEnd; idx += 1) {
          const ch = plainPara[idx]!;
          if (ch === '|') {
            isTableRow = true;
            break;
          }
          if (ch !== ' ' && ch !== '\t' && ch !== '\u00a0' && !/\s/.test(ch)) {
            break;
          }
        }
        tableRowByStart.set(rowStart, isTableRow);
      }
      return isTableRow ? { start: rowStart, end: rowEnd } : null;
    };
    if (compFalses.length > 0 || issuesPositives.length > 0) {
      const allIncomparableMarkers = [...compFalses, ...issuesPositives];
      if (compTrues.length > 0) {
        const compFalseClauses = compFalses.map((cf) => getHwClauseBounds(cf.start, cf.end));
        const unscopedIssuesPositives: Array<{
          readonly start: number;
          readonly end: number;
          readonly raw: string;
        }> = [];
        let cfClauseIdx = -1;
        for (let ii = 0; ii < issuesPositives.length; ii += 1) {
          const ip = issuesPositives[ii]!;
          while (
            cfClauseIdx + 1 < compFalseClauses.length &&
            compFalseClauses[cfClauseIdx + 1]!.start <= ip.start
          ) {
            cfClauseIdx += 1;
          }
          const coveredByCompFalse =
            cfClauseIdx >= 0 && compFalseClauses[cfClauseIdx]!.end >= ip.end;
          if (!coveredByCompFalse) {
            unscopedIssuesPositives.push(ip);
          }
        }
        for (let ti = 0; ti < compTrues.length; ti += 1) {
          const ct = compTrues[ti]!;
          const ctClause = getHwClauseBounds(ct.start, ct.end);
          const sameClauseConflict =
            findFirstInRange(compFalses, ctClause.start, ctClause.end) ??
            findFirstInRange(issuesPositives, ctClause.start, ctClause.end);
          if (sameClauseConflict !== undefined) {
            errors.push(
              `Contradictory comparability declaration: cannot declare "${ct.raw}" alongside "${sameClauseConflict.raw}" in the same clause`,
            );
            continue;
          }
          const ctRow = getTableRowSpan(ct.start, ct.end);
          if (ctRow !== null) {
            const sameRowConflict =
              findFirstInRange(compFalses, ctRow.start, ctRow.end) ??
              findFirstInRange(issuesPositives, ctRow.start, ctRow.end);
            if (sameRowConflict !== undefined) {
              errors.push(
                `Contradictory comparability declaration: cannot declare "${ct.raw}" alongside "${sameRowConflict.raw}" in the same table row`,
              );
            }
            continue;
          }
          const hasLocalIssuesZero =
            findFirstInRange(issuesZeros, ctClause.start, ctClause.end) !== undefined;
          if (!hasLocalIssuesZero) {
            const segIdx = upperBoundByEnd(segments, ct.start);
            const ctSeg =
              segIdx < segments.length && segments[segIdx]!.start <= ct.start
                ? segments[segIdx]!
                : null;
            if (ctSeg !== null) {
              const sameSegIssue = findFirstInRange(
                unscopedIssuesPositives,
                ctSeg.start,
                ctSeg.end,
              );
              if (sameSegIssue !== undefined) {
                errors.push(
                  `Contradictory comparability declaration: cannot declare "${ct.raw}" alongside "${sameSegIssue.raw}" in the same sentence`,
                );
              }
            }
          }
        }
      }

      const checkedScopeKeys = new Set<string>();
      for (let mi = 0; mi < allIncomparableMarkers.length; mi += 1) {
        const marker = allIncomparableMarkers[mi]!;
        let scopeKey: string;
        let scopeText: string | null = null;
        const markerRow = getTableRowSpan(marker.start, marker.end);
        if (markerRow !== null) {
          scopeKey = `row:${markerRow.start}:${markerRow.end}`;
        } else if (compTrues.length > 0) {
          const segIdx = upperBoundByEnd(segments, marker.start);
          const markerSeg =
            segIdx < segments.length && segments[segIdx]!.start <= marker.start
              ? segments[segIdx]!
              : null;
          if (markerSeg !== null) {
            scopeKey = `seg:${markerSeg.start}:${markerSeg.end}`;
            scopeText = markerSeg.text;
          } else {
            scopeKey = 'para';
            scopeText = plainPara;
          }
        } else {
          scopeKey = 'para';
          scopeText = plainPara;
        }
        if (checkedScopeKeys.has(scopeKey)) {
          continue;
        }
        checkedScopeKeys.add(scopeKey);
        if (scopeText === null && markerRow !== null) {
          scopeText = plainPara.slice(markerRow.start, markerRow.end);
        }
        const resolvedScopeText = scopeText ?? plainPara;
        if (
          hasHealthyPassingClaimText(resolvedScopeText) ||
          hasSameMethodologyClaimText(resolvedScopeText) ||
          positiveProofClaimPattern.test(normalizeSpaceRuns(resolvedScopeText))
        ) {
          errors.push(
            `Incomparable spread citation (${marker.raw}) cannot appear alongside passing/healthy/same-methodology or affirmative proof claims`,
          );
        } else if (!hasIncomparableDisclosureText(resolvedScopeText)) {
          errors.push(
            `Incomparable spread citation (${marker.raw}) must explicitly disclose incomparability/gate failure instead of silently passing`,
          );
        }
      }
    }

    // [R96-4b / R95-2] Always validate *HighVarianceWarning=false claims (even in non-high-variance paragraphs)
    // and prevent cross-subject hijacking of a historical low spreadRatio across comma/colon/em-dash boundaries.
    interface ClauseCitationBucket {
      readonly citations: ParsedSpreadCitation[];
      allLow: boolean;
    }
    interface ClauseHwEntry {
      readonly clauseStart: number;
      readonly clauseEnd: number;
      readonly tail: ClauseCitationBucket;
      readonly p95: ClauseCitationBucket;
      readonly simactivep95: ClauseCitationBucket;
      readonly p99: ClauseCitationBucket;
      readonly simactivep99: ClauseCitationBucket;
      readonly bare: ClauseCitationBucket;
      readonly primaryP50: ClauseCitationBucket;
      readonly simactivep50: ClauseCitationBucket;
      readonly simactiveOrP50: ClauseCitationBucket;
      readonly allP50Low: boolean;
      readonly allP50NonSimActiveLow: boolean;
      readonly allSimActiveLow: boolean;
      subjectIndex: PrecomputedHwSubjectIndex | null;
    }
    interface SegTopHwEntry {
      readonly origToTop: Int32Array;
      readonly subjectIndex: PrecomputedHwSubjectIndex;
    }
    let clauseHwCache: Map<string, ClauseHwEntry> | null = null;
    let segTopHwCache: Map<number, SegTopHwEntry> | null = null;
    const makeBucket = (): ClauseCitationBucket => ({ citations: [], allLow: true });
    const pushBucket = (bucket: ClauseCitationBucket, c: ParsedSpreadCitation): void => {
      bucket.citations.push(c);
      if (c.isHighVariance) {
        bucket.allLow = false;
      }
    };
    const getClauseHwEntry = (clauseStart: number, clauseEnd: number): ClauseHwEntry => {
      if (clauseHwCache === null) {
        clauseHwCache = new Map<string, ClauseHwEntry>();
      }
      const key = `${clauseStart}:${clauseEnd}`;
      const cached = clauseHwCache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const citStartIdx = upperBoundByEnd(paraCitations, clauseStart);
      const citEndIdx = lowerBoundByStart(paraCitations, clauseEnd, citStartIdx);
      const tail = makeBucket();
      const p95 = makeBucket();
      const simactivep95 = makeBucket();
      const p99 = makeBucket();
      const simactivep99 = makeBucket();
      const bare = makeBucket();
      const primaryP50 = makeBucket();
      const simactivep50 = makeBucket();
      const simactiveOrP50 = makeBucket();
      let allP50Low = true;
      let allP50NonSimActiveLow = true;
      let allSimActiveLow = true;
      for (let ci = citStartIdx; ci < citEndIdx; ci += 1) {
        const c = paraCitations[ci]!;
        if (c.kind === 'p95' || c.kind === 'p99') {
          pushBucket(tail, c);
        }
        if (c.kind === 'p95') {
          pushBucket(p95, c);
        }
        if (c.rawPrefix === 'simactivep95') {
          pushBucket(simactivep95, c);
        }
        if (c.kind === 'p99') {
          pushBucket(p99, c);
        }
        if (c.rawPrefix === 'simactivep99') {
          pushBucket(simactivep99, c);
        }
        if (c.rawPrefix === '') {
          pushBucket(bare, c);
        }
        if (primaryP50SpreadPrefixes.has(c.rawPrefix)) {
          pushBucket(primaryP50, c);
        }
        if (c.rawPrefix === 'simactivep50') {
          pushBucket(simactivep50, c);
        }
        if (c.rawPrefix === 'simactive' || c.rawPrefix === 'simactivep50') {
          pushBucket(simactiveOrP50, c);
        }
        if (c.kind === 'p50' && c.isHighVariance) {
          allP50Low = false;
          if (c.rawPrefix !== 'simactive') {
            allP50NonSimActiveLow = false;
          }
        }
        if (c.rawPrefix === 'simactive' && c.isHighVariance) {
          allSimActiveLow = false;
        }
      }
      const entry: ClauseHwEntry = {
        clauseStart,
        clauseEnd,
        tail,
        p95,
        simactivep95,
        p99,
        simactivep99,
        bare,
        primaryP50,
        simactivep50,
        simactiveOrP50,
        allP50Low,
        allP50NonSimActiveLow,
        allSimActiveLow,
        subjectIndex: null,
      };
      clauseHwCache.set(key, entry);
      return entry;
    };
    const classifyClauseHwSubjectPrefix = (
      entry: ClauseHwEntry,
      pos: number,
    ): 'historical' | 'current' | null => {
      if (pos <= entry.clauseStart) {
        return null;
      }
      if (entry.subjectIndex === null) {
        entry.subjectIndex = buildHwSubjectIndex(plainPara.slice(entry.clauseStart, entry.clauseEnd));
      }
      return classifyHwSubjectPrefix(entry.subjectIndex, pos - entry.clauseStart);
    };
    const getHwSegInfo = (
      pos: number,
    ): { readonly key: number; readonly start: number; readonly end: number } => {
      const segIdx = upperBoundByEnd(segments, pos);
      if (segIdx < segments.length && segments[segIdx]!.start <= pos) {
        const seg = segments[segIdx]!;
        return { key: segIdx, start: seg.start, end: seg.end };
      }
      return { key: -1, start: 0, end: plainPara.length };
    };
    const classifySegTopHwSubjectPrefix = (
      segInfo: { readonly key: number; readonly start: number; readonly end: number },
      pos: number,
    ): 'historical' | 'current' | null => {
      if (pos <= segInfo.start) {
        return null;
      }
      if (segTopHwCache === null) {
        segTopHwCache = new Map<number, SegTopHwEntry>();
      }
      let entry = segTopHwCache.get(segInfo.key);
      if (entry === undefined) {
        entry = buildTopLevelParenPrefixIndex(plainPara.slice(segInfo.start, segInfo.end));
        segTopHwCache.set(segInfo.key, entry);
      }
      const relPos = pos - segInfo.start;
      const clampedRelPos =
        relPos >= entry.origToTop.length ? entry.origToTop.length - 1 : relPos;
      const topEnd = entry.origToTop[clampedRelPos]!;
      return classifyHwSubjectPrefix(entry.subjectIndex, topEnd);
    };

    let prevHwEnd = 0;
    for (const hwMatch of plainPara.matchAll(highVarFalsePattern)) {
      const token = extractPrecedingMetricToken(
        plainPara,
        hwMatch.index ?? 0,
        hwMatch[0].length,
        prevHwEnd,
      );
      prevHwEnd = token.end;
      const hwPrefix = token.prefix.toLowerCase();
      const hwStart = token.start;
      const hwEnd = token.end;
      const hwClause = getHwClauseBounds(hwStart, hwEnd);
      const clauseStart = hwClause.start;
      const clauseEnd = hwClause.end;
      const clauseEntry = getClauseHwEntry(clauseStart, clauseEnd);
      let scopedBucket: ClauseCitationBucket | null;
      let scopeDesc: string;
      let extraScopeOk = true;
      if (hwPrefix === 'tail') {
        scopedBucket = clauseEntry.tail;
        scopeDesc = `<=${p95ThresholdPct}%/${p99ThresholdPct}% tail spreadRatio`;
      } else if (hwPrefix === 'p95') {
        scopedBucket = clauseEntry.p95;
        scopeDesc = `<=${p95ThresholdPct}% p95 spreadRatio`;
      } else if (hwPrefix === 'simactivep95') {
        scopedBucket = clauseEntry.simactivep95;
        scopeDesc = `<=${p95ThresholdPct}% simActiveP95 spreadRatio`;
      } else if (hwPrefix === 'p99') {
        scopedBucket = clauseEntry.p99;
        scopeDesc = `<=${p99ThresholdPct}% p99 spreadRatio`;
      } else if (hwPrefix === 'simactivep99') {
        scopedBucket = clauseEntry.simactivep99;
        scopeDesc = `<=${p99ThresholdPct}% simActiveP99 spreadRatio`;
      } else if (hwPrefix === '') {
        if (clauseEntry.bare.citations.length > 0) {
          scopedBucket = clauseEntry.bare;
          extraScopeOk = clauseEntry.allP50NonSimActiveLow;
        } else {
          scopedBucket = clauseEntry.simactiveOrP50;
          extraScopeOk = clauseEntry.allP50Low;
        }
        scopeDesc = `<=${p50ThresholdPct}% spreadRatio`;
      } else if (hwPrefix === 'p50') {
        scopedBucket = clauseEntry.primaryP50;
        extraScopeOk = clauseEntry.allP50Low;
        scopeDesc = `<=${p50ThresholdPct}% p50/simActive spreadRatio`;
      } else if (hwPrefix === 'simactivep50') {
        scopedBucket = clauseEntry.simactivep50;
        extraScopeOk = clauseEntry.allSimActiveLow;
        scopeDesc = `<=${p50ThresholdPct}% simActiveP50 spreadRatio`;
      } else if (hwPrefix === 'simactive') {
        scopedBucket = clauseEntry.simactiveOrP50;
        scopeDesc = `<=${p50ThresholdPct}% simActive spreadRatio`;
      } else {
        scopedBucket = null;
        extraScopeOk = false;
        scopeDesc = 'recognized *HighVarianceWarning=false prefix';
      }
      let pairedWithLocalLowSpread = false;
      if (
        extraScopeOk &&
        scopedBucket !== null &&
        scopedBucket.citations.length > 0 &&
        scopedBucket.allLow
      ) {
        // [R104-3] O(1) bounded inspection of an immediate trailing historical tag after spreadRatio
        const hasTrailingHistoricalTag = (boundedTrail: string): boolean => {
          const delimMatch = trailingHwSubclauseDelimPattern.exec(boundedTrail);
          const head = delimMatch !== null ? boundedTrail.slice(0, delimMatch.index) : boundedTrail;
          let headAllowsFallthrough = head.trim().length === 0;
          if (!headAllowsFallthrough) {
            const normHead = normalizeSpaceRuns(head);
            const firstCurStart = findFirstUnblockedMatchStart(
              normHead,
              hwCurrentSubjectPattern,
              isBlockedHwCurPrefix,
            );
            const headBeforeCur =
              firstCurStart !== -1
                ? stripTrailingHwConjunctions(normHead.slice(0, firstCurStart))
                : normHead;
            if (headBeforeCur.trim().length === 0) {
              return false;
            }
            if (isPureHistoricalAttributionClause(headBeforeCur)) {
              return true;
            }
            if (
              classifyHwSubject(headBeforeCur) === 'historical' &&
              !hwComparativeClausePattern.test(stripDisclaimerOnlyCompare(headBeforeCur))
            ) {
              return true;
            }
            headAllowsFallthrough =
              firstCurStart === -1 &&
              classifyHwSubject(normHead) === null &&
              !hwOtherMetricTokenPattern.test(normHead);
          }
          if (
            headAllowsFallthrough &&
            delimMatch !== null &&
            (delimMatch[0] === ',' ||
              delimMatch[0] === '，' ||
              delimMatch[0] === ':' ||
              delimMatch[0] === '：' ||
              delimMatch[0] === '——' ||
              delimMatch[0] === '—')
          ) {
            const afterDelim = skipLeadingHwDelimOrNote(
              boundedTrail.slice(delimMatch.index + delimMatch[0].length),
            );
            const nextDelimMatch = trailingHwSubclauseDelimPattern.exec(afterDelim);
            const nextSub =
              nextDelimMatch !== null ? afterDelim.slice(0, nextDelimMatch.index) : afterDelim;
            const normNextSub = normalizeSpaceRuns(nextSub);
            const firstCurStart = findFirstUnblockedMatchStart(
              normNextSub,
              hwCurrentSubjectPattern,
              isBlockedHwCurPrefix,
            );
            const nextSubBeforeCur =
              firstCurStart !== -1
                ? stripTrailingHwConjunctions(normNextSub.slice(0, firstCurStart))
                : normNextSub;
            if (nextSubBeforeCur.trim().length === 0) {
              return false;
            }
            return isPureHistoricalAttributionClause(nextSubBeforeCur);
          }
          return false;
        };
        const extractImmediateBoundedParenCandidates = (parenPos: number): readonly string[] => {
          if (parenPos >= plainPara.length) {
            return [];
          }
          const openCh = plainPara[parenPos]!;
          if (openCh !== '(' && openCh !== '（') {
            return [];
          }
          const scanEnd = Math.min(plainPara.length, parenPos + 96);
          let depth = 1;
          let closePos = -1;
          let firstStopPos = -1;
          let firstCloseAtDepth1 = -1;
          let lastCloseBeforeStop = -1;
          let sawNonLeadingContent = false;
          let currentDepth2IsLeading = false;
          for (let idx = parenPos + 1; idx < scanEnd; idx += 1) {
            const ch = plainPara[idx]!;
            if (ch === '\n' || ch === '|') {
              if (firstStopPos === -1) {
                firstStopPos = idx;
              }
              break;
            }
            if (
              firstStopPos === -1 &&
              (ch === '。' ||
                ch === '！' ||
                ch === '？' ||
                ((ch === '.' || ch === '!' || ch === '?') &&
                  (idx + 1 >= plainPara.length || /[\s)）]/.test(plainPara[idx + 1]!))))
            ) {
              firstStopPos = idx;
            }
            if (ch === '(' || ch === '（') {
              if (depth === 1) {
                currentDepth2IsLeading = !sawNonLeadingContent;
              }
              depth += 1;
            } else if (ch === ')' || ch === '）') {
              depth -= 1;
              if (depth === 0) {
                closePos = idx;
                break;
              }
              if (firstStopPos === -1 && currentDepth2IsLeading) {
                if (depth === 1 && firstCloseAtDepth1 === -1) {
                  firstCloseAtDepth1 = idx;
                }
                lastCloseBeforeStop = idx;
              }
              if (depth === 1) {
                currentDepth2IsLeading = false;
              }
            } else if (depth === 1 && !/\s/.test(ch)) {
              sawNonLeadingContent = true;
            }
          }
          if (closePos !== -1) {
            return closePos > parenPos + 1 ? [plainPara.slice(parenPos + 1, closePos)] : [];
          }
          const resolvedEnd = firstStopPos !== -1 ? firstStopPos : scanEnd;
          const out: string[] = [];
          const pushCandidateEnd = (endPos: number): void => {
            if (endPos <= parenPos + 1 || endPos > resolvedEnd) {
              return;
            }
            const slice = plainPara.slice(parenPos + 1, endPos);
            if (!out.includes(slice)) {
              out.push(slice);
            }
          };
          if (firstCloseAtDepth1 !== -1 && firstCloseAtDepth1 < resolvedEnd) {
            pushCandidateEnd(firstCloseAtDepth1);
          }
          if (lastCloseBeforeStop !== -1 && lastCloseBeforeStop < resolvedEnd) {
            pushCandidateEnd(lastCloseBeforeStop);
          }
          pushCandidateEnd(resolvedEnd);
          return out;
        };
        const findLeadingBalancedParenClose = (s: string): number => {
          if (s.length < 2) {
            return -1;
          }
          const first = s[0]!;
          if (first !== '(' && first !== '（') {
            return -1;
          }
          let depth = 0;
          for (let i = 0; i < s.length; i += 1) {
            const ch = s[i]!;
            if (ch === '(' || ch === '（') {
              depth += 1;
            } else if (ch === ')' || ch === '）') {
              depth -= 1;
              if (depth === 0) {
                return i;
              }
            }
          }
          return -1;
        };
        const matchesPureParenAttribution = (
          inner: string,
          isPureAttribution: (raw: string) => boolean,
        ): boolean => {
          if (isPureAttribution(inner)) {
            return true;
          }
          let cur = peelMetaParensAndNotes(inner);
          while (cur.length > 0) {
            if (isPureAttribution(cur)) {
              return true;
            }
            const leadingSub = extractParenLeadingSubclause(cur);
            if (leadingSub.length > 0) {
              if (isPureAttribution(leadingSub)) {
                return true;
              }
              const peeledLeading = peelMetaParensAndNotes(leadingSub);
              if (peeledLeading.length > 0 && isPureAttribution(peeledLeading)) {
                return true;
              }
            }
            const closeIdx = findLeadingBalancedParenClose(cur);
            if (closeIdx <= 0 || closeIdx >= cur.length - 1) {
              break;
            }
            const headParenInner = cur.slice(1, closeIdx);
            if (isPureAttribution(headParenInner)) {
              return true;
            }
            const next = peelMetaParensAndNotes(headParenInner);
            if (next.length >= cur.length) {
              break;
            }
            cur = next;
          }
          return false;
        };
        const isHistoricalParenCandidate = (
          inner: string,
          pureAttributionOnly: boolean,
        ): boolean => {
          if (matchesPureParenAttribution(inner, isPureHistoricalAttributionClause)) {
            return true;
          }
          if (pureAttributionOnly) {
            return false;
          }
          return (
            !hwOtherMetricTokenPattern.test(inner) &&
            classifyHwSubject(inner) === 'historical' &&
            !hwComparativeClausePattern.test(stripDisclaimerOnlyCompare(inner))
          );
        };
        const hasImmediateHistoricalParenAt = (
          parenPos: number,
          pureAttributionOnly = false,
        ): boolean => {
          const candidates = extractImmediateBoundedParenCandidates(parenPos);
          for (let ci = 0; ci < candidates.length; ci += 1) {
            if (isHistoricalParenCandidate(candidates[ci]!, pureAttributionOnly)) {
              return true;
            }
          }
          return false;
        };
        const isCurrentParenCandidate = (
          inner: string,
          pureAttributionOnly: boolean,
        ): boolean => {
          if (matchesPureParenAttribution(inner, isPureCurrentAttributionClause)) {
            return true;
          }
          if (pureAttributionOnly) {
            return false;
          }
          return !hwOtherMetricTokenPattern.test(inner) && classifyHwSubject(inner) === 'current';
        };
        const hasTrailingCurrentTag = (
          boundedTrail: string,
          parenPos: number,
          canCheckParen: boolean,
        ): boolean => {
          const delimMatch = trailingHwSubclauseDelimPattern.exec(boundedTrail);
          const head = delimMatch !== null ? boundedTrail.slice(0, delimMatch.index) : boundedTrail;
          let headAllowsFallthrough = head.trim().length === 0;
          let headHadHistoricalSubject = false;
          if (!headAllowsFallthrough) {
            const normHead = normalizeSpaceRuns(head);
            const firstHistStart = findFirstUnblockedMatchStart(
              normHead,
              hwHistoricalSubjectPattern,
              isBlockedHwHistPrefix,
            );
            headHadHistoricalSubject = firstHistStart !== -1;
            const headBeforeHist =
              firstHistStart !== -1
                ? stripTrailingHwConjunctions(normHead.slice(0, firstHistStart))
                : normHead;
            if (headBeforeHist.trim().length === 0) {
              return false;
            }
            if (isPureCurrentAttributionClause(headBeforeHist)) {
              return true;
            }
            if (
              !hwOtherMetricTokenPattern.test(headBeforeHist) &&
              classifyHwSubject(headBeforeHist) === 'current'
            ) {
              return true;
            }
            headAllowsFallthrough =
              firstHistStart === -1 &&
              classifyHwSubject(normHead) === null &&
              !hwOtherMetricTokenPattern.test(normHead);
          }
          if (
            headAllowsFallthrough &&
            delimMatch !== null &&
            (delimMatch[0] === ',' ||
              delimMatch[0] === '，' ||
              delimMatch[0] === ':' ||
              delimMatch[0] === '：' ||
              delimMatch[0] === '——' ||
              delimMatch[0] === '—')
          ) {
            const afterDelim = skipLeadingHwDelimOrNote(
              boundedTrail.slice(delimMatch.index + delimMatch[0].length),
            );
            const nextDelimMatch = trailingHwSubclauseDelimPattern.exec(afterDelim);
            const nextSub =
              nextDelimMatch !== null ? afterDelim.slice(0, nextDelimMatch.index) : afterDelim;
            const normNextSub = normalizeSpaceRuns(nextSub);
            const firstHistStart = findFirstUnblockedMatchStart(
              normNextSub,
              hwHistoricalSubjectPattern,
              isBlockedHwHistPrefix,
            );
            const nextSubBeforeHist =
              firstHistStart !== -1
                ? stripTrailingHwConjunctions(normNextSub.slice(0, firstHistStart))
                : normNextSub;
            if (
              nextSubBeforeHist.trim().length > 0 &&
              isPureCurrentAttributionClause(nextSubBeforeHist)
            ) {
              return true;
            }
          }
          if (
            !headHadHistoricalSubject &&
            canCheckParen &&
            classifyHwSubject(boundedTrail) === null
          ) {
            const pureOnly = !hwEmptyOrPunctTrailPattern.test(boundedTrail);
            const candidates = extractImmediateBoundedParenCandidates(parenPos);
            for (let ci = 0; ci < candidates.length; ci += 1) {
              if (isCurrentParenCandidate(candidates[ci]!, pureOnly)) {
                return true;
              }
            }
          }
          return false;
        };
        const scopedCitations = scopedBucket.citations;
        const winStart = upperBoundByEnd(scopedCitations, hwStart - 81);
        const winEnd = lowerBoundByStart(scopedCitations, hwEnd + 81, winStart);
        for (let ci = winStart; ci < winEnd; ci += 1) {
          const c = scopedCitations[ci]!;
          const dist = Math.min(Math.abs(hwStart - c.end), Math.abs(c.start - hwEnd));
          if (dist > 80) {
            continue;
          }
          if (c.end <= hwStart) {
            const gapText = plainPara.slice(c.end, hwStart);
            const hwIsCurrent =
              classifyHwSubject(gapText) === 'current' ||
              hasTrailingCurrentTag(
                plainPara.slice(hwEnd, Math.min(clauseEnd, hwEnd + 96)),
                clauseEnd,
                clauseEnd - hwEnd <= 96,
              );
            if (!hwIsCurrent) {
              pairedWithLocalLowSpread = true;
              break;
            }
            if (hasTrailingHistoricalTag(gapText)) {
              continue;
            }
            let cSubject = classifyClauseHwSubjectPrefix(clauseEntry, c.start);
            if (cSubject === null) {
              const segInfo = getHwSegInfo(c.start);
              if (segInfo.start < clauseStart) {
                cSubject = classifySegTopHwSubjectPrefix(segInfo, c.start);
              }
            }
            if (cSubject !== 'historical') {
              pairedWithLocalLowSpread = true;
              break;
            }
          } else {
            const gapText = plainPara.slice(hwEnd, c.start);
            const cTrail = plainPara.slice(c.end, Math.min(clauseEnd, c.end + 96));
            const gapHasHistorical =
              classifyHwSubject(gapText) === 'historical' &&
              !hwComparativeClausePattern.test(stripDisclaimerOnlyCompare(gapText));
            const cTrailAllowsImmediateParen =
              clauseEnd - c.end <= 96 && classifyHwSubject(cTrail) === null;
            const cTrailPureParenOnly = !hwEmptyOrPunctTrailPattern.test(cTrail);
            const cIsHistorical =
              gapHasHistorical ||
              hasTrailingHistoricalTag(cTrail) ||
              (cTrailAllowsImmediateParen &&
                hasImmediateHistoricalParenAt(clauseEnd, cTrailPureParenOnly));
            if (!cIsHistorical) {
              pairedWithLocalLowSpread = true;
              break;
            }
            let hwSubject = classifyClauseHwSubjectPrefix(clauseEntry, hwStart);
            if (hwSubject === null) {
              const segInfo = getHwSegInfo(hwStart);
              if (segInfo.start < clauseStart) {
                hwSubject = classifySegTopHwSubjectPrefix(segInfo, hwStart);
              }
            }
            if (hwSubject === 'historical') {
              pairedWithLocalLowSpread = true;
              break;
            }
          }
        }
      }
      if (!pairedWithLocalLowSpread) {
        errors.push(
          hasHighVarCitation
            ? `High-variance paragraph cannot declare "${token.raw}" outside an explicit local ${scopeDesc} clause`
            : `Cannot declare "${token.raw}" without an explicit local ${scopeDesc} citation in the same clause`,
        );
      }
    }

    if (!hasHighVarCitation) {
      continue;
    }

    const clusters: SpreadCitationCluster[] = [];
    const clusterIdxByCitation: number[] = [];
    for (let idx = 0; idx < paraCitations.length; idx += 1) {
      const c = paraCitations[idx]!;
      const prevCluster = clusters.length > 0 ? clusters[clusters.length - 1]! : null;
      const gapText = prevCluster !== null ? plainPara.slice(prevCluster.end, c.start) : '';
      if (
        prevCluster !== null &&
        !prevCluster.metricKeys.has(c.metricKey) &&
        sameRunMetricGapPattern.test(gapText) &&
        !commitHashRefPattern.test(gapText)
      ) {
        prevCluster.end = c.end;
        prevCluster.metricKeys.add(c.metricKey);
        clusterIdxByCitation.push(clusters.length - 1);
      } else {
        clusters.push({
          start: c.start,
          end: c.end,
          metricKeys: new Set<string>([c.metricKey]),
        });
        clusterIdxByCitation.push(clusters.length - 1);
      }
    }

    const isValidAttachedParenCaveat = (paren: string): boolean => {
      if (paren.length < 2 || /spreadRatio\s*[:=：＝≈~～为]/i.test(paren)) {
        return false;
      }
      const inner = paren.slice(1, -1);
      if (negatedCaveatPattern.test(normalizeSpaceRuns(inner))) {
        return false;
      }
      const topSegs = splitTopLevelParenSegments(inner);
      const firstSeg = (topSegs[0] ?? '').trim();
      if (firstSeg.length === 0 || historicalRefPattern.test(firstSeg)) {
        return false;
      }
      if (positiveCaveatPattern.test(stripNestedParensWithSentenceStop(firstSeg))) {
        return !topSegs.slice(1).some((seg) => isPureHistoricalAttributionClause(seg));
      }
      for (let si = 1; si < topSegs.length; si += 1) {
        const nextSeg = topSegs[si]!.trim();
        if (nextSeg.length === 0) {
          continue;
        }
        const topNextSeg = extractTopLevelParenText(nextSeg);
        return (
          topNextSeg.length > 0 &&
          prescriptiveAbDisclaimerPattern.test(topNextSeg) &&
          !historicalRefPattern.test(nextSeg) &&
          !topSegs.slice(si + 1).some((seg) => isPureHistoricalAttributionClause(seg))
        );
      }
      return false;
    };

    const isValidPlainCaveatAtom = (atom: string): boolean =>
      positiveCaveatPattern.test(atom) && !historicalRefPattern.test(atom);

    const isValidSingleClusterSubclause = (
      outer: string,
      parens: readonly string[],
      hasBlockedHistorical: boolean,
    ): boolean => {
      if (
        hasBlockedHistorical ||
        historicalRefPattern.test(outer) ||
        parens.some((p) => historicalRefPattern.test(p))
      ) {
        return false;
      }
      if (positiveCaveatPattern.test(outer)) {
        return true;
      }
      for (let pi = 0; pi < parens.length; pi += 1) {
        if (isValidAttachedParenCaveat(parens[pi]!)) {
          return true;
        }
      }
      return false;
    };

    const isSubclauseDelimChar = (ch: string): boolean => ch === '，' || ch === ',' || ch === '、';

    const hasPureHistoricalAttributionParen = (parens: readonly string[]): boolean => {
      for (let pi = 0; pi < parens.length; pi += 1) {
        const p = parens[pi]!;
        const innerSegs = splitTopLevelParenSegments(p.slice(1, -1));
        if (innerSegs.some((seg) => isPureHistoricalAttributionClause(seg))) {
          return true;
        }
      }
      return false;
    };

    const hasSmuggledHistoricalAttributionParen = (text: string): boolean => {
      if (!text.includes('(') && !text.includes('（')) {
        return false;
      }
      const matchClose = buildMatchedParenCloseIndices(text);
      for (let i = 0; i < text.length; i += 1) {
        const closeIdx = matchClose[i]!;
        if (closeIdx !== -1) {
          const innerSegs = splitTopLevelParenSegments(text.slice(i + 1, closeIdx));
          if (innerSegs.some((seg) => isPureHistoricalAttributionClause(seg))) {
            return true;
          }
          i = closeIdx;
        }
      }
      return false;
    };

    const hasValidSingleClusterBeforeCaveat = (beforeText: string): boolean => {
      if (beforeText.length === 0) {
        return false;
      }
      const matchClose = buildMatchedParenCloseIndices(beforeText);
      const subclauses: Array<{
        readonly outer: string;
        readonly parens: readonly string[];
        readonly hasBlockedHistorical: boolean;
        readonly raw: string;
      }> = [];
      let outerParts: string[] = [];
      let parens: string[] = [];
      let hasBlockedHistorical = false;
      let chunkStart = 0;
      let curSubclauseStart = 0;
      let inUnclosedParen = false;
      const flushSubclause = (endIdx: number): void => {
        if (endIdx > chunkStart) {
          outerParts.push(beforeText.slice(chunkStart, endIdx));
        }
        if (outerParts.length > 0 || parens.length > 0) {
          subclauses.push({
            outer: outerParts.join(''),
            parens,
            hasBlockedHistorical,
            raw: beforeText.slice(curSubclauseStart, endIdx),
          });
          outerParts = [];
          parens = [];
          hasBlockedHistorical = false;
        }
      };
      for (let i = 0; i < beforeText.length; i += 1) {
        const closeIdx = matchClose[i]!;
        if (closeIdx !== -1) {
          if (i > chunkStart) {
            outerParts.push(beforeText.slice(chunkStart, i));
          }
          outerParts.push(' ');
          const parenText = beforeText.slice(i, closeIdx + 1);
          if (!inUnclosedParen || !containsSentenceStop(beforeText, i + 1, closeIdx)) {
            parens.push(parenText);
          } else if (historicalRefPattern.test(parenText)) {
            hasBlockedHistorical = true;
          }
          i = closeIdx;
          chunkStart = closeIdx + 1;
          continue;
        }
        const ch = beforeText[i]!;
        if (ch === '(' || ch === '（') {
          inUnclosedParen = true;
          continue;
        }
        if (isSentenceStopChar(beforeText, i)) {
          if (inUnclosedParen && historicalRefPattern.test(beforeText.slice(curSubclauseStart, i))) {
            return false;
          }
          subclauses.length = 0;
          outerParts = [];
          parens = [];
          hasBlockedHistorical = false;
          chunkStart = i + 1;
          curSubclauseStart = i + 1;
          continue;
        }
        if (!inUnclosedParen && isSubclauseDelimChar(ch)) {
          flushSubclause(i);
          chunkStart = i + 1;
          curSubclauseStart = i + 1;
        }
      }
      flushSubclause(beforeText.length);
      if (
        subclauses.some(
          (sub) =>
            isPureHistoricalAttributionClause(sub.raw) ||
            hasPureHistoricalAttributionParen(sub.parens),
        )
      ) {
        return false;
      }
      for (let si = 0; si < subclauses.length; si += 1) {
        const sub = subclauses[si]!;
        if (isValidSingleClusterSubclause(sub.outer, sub.parens, sub.hasBlockedHistorical)) {
          return true;
        }
      }
      return false;
    };

    const hasValidSingleClusterAfterCaveat = (afterText: string): boolean => {
      if (afterText.length === 0) {
        return false;
      }
      const matchClose = buildMatchedParenCloseIndices(afterText);
      const subclauses: Array<{
        readonly outer: string;
        readonly parens: readonly string[];
        readonly hasBlockedHistorical: boolean;
        readonly raw: string;
      }> = [];
      let outerParts: string[] = [];
      let parens: string[] = [];
      let hasBlockedHistorical = false;
      let chunkStart = 0;
      let curSubclauseStart = 0;
      let inUnclosedParen = false;
      let unclosedParenStart = -1;
      const flushSubclause = (endIdx: number): void => {
        if (endIdx > chunkStart) {
          outerParts.push(afterText.slice(chunkStart, endIdx));
        }
        if (outerParts.length > 0 || parens.length > 0) {
          subclauses.push({
            outer: outerParts.join(''),
            parens,
            hasBlockedHistorical,
            raw: afterText.slice(curSubclauseStart, endIdx),
          });
          outerParts = [];
          parens = [];
          hasBlockedHistorical = false;
        }
      };
      const anySubclauseValid = (): boolean => {
        if (
          subclauses.some(
            (sub) =>
              isPureHistoricalAttributionClause(sub.raw) ||
              hasPureHistoricalAttributionParen(sub.parens),
          )
        ) {
          return false;
        }
        for (let si = 0; si < subclauses.length; si += 1) {
          const sub = subclauses[si]!;
          if (isValidSingleClusterSubclause(sub.outer, sub.parens, sub.hasBlockedHistorical)) {
            return true;
          }
        }
        return false;
      };
      for (let i = 0; i < afterText.length; i += 1) {
        const closeIdx = matchClose[i]!;
        if (closeIdx !== -1) {
          if (i > chunkStart) {
            outerParts.push(afterText.slice(chunkStart, i));
          }
          outerParts.push(' ');
          const parenText = afterText.slice(i, closeIdx + 1);
          if (!inUnclosedParen || !containsSentenceStop(afterText, i + 1, closeIdx)) {
            parens.push(parenText);
          } else if (historicalRefPattern.test(parenText)) {
            hasBlockedHistorical = true;
          }
          i = closeIdx;
          chunkStart = closeIdx + 1;
          continue;
        }
        const ch = afterText[i]!;
        if (ch === '(' || ch === '（') {
          inUnclosedParen = true;
          unclosedParenStart = i;
          continue;
        }
        if (isSentenceStopChar(afterText, i)) {
          flushSubclause(i);
          if (anySubclauseValid()) {
            return true;
          }
          if (
            (inUnclosedParen &&
              afterText.slice(unclosedParenStart + 1, i).trim().length === 0) ||
            historicalRefPattern.test(afterText.slice(0, i))
          ) {
            return false;
          }
          let k = i + 1;
          while (k < afterText.length && (/\s/.test(afterText[k]!) || isSentenceStopChar(afterText, k))) {
            k += 1;
          }
          if (k >= afterText.length || afterText[k] === ')' || afterText[k] === '）') {
            return false;
          }
          const nextStart = k;
          let inInnerUnclosedParen = false;
          while (k < afterText.length) {
            const innerClose = matchClose[k]!;
            if (innerClose !== -1) {
              k = innerClose + 1;
              continue;
            }
            const innerCh = afterText[k]!;
            if (innerCh === '(' || innerCh === '（') {
              inInnerUnclosedParen = true;
              k += 1;
              continue;
            }
            if (
              !inInnerUnclosedParen &&
              (innerCh === ')' || innerCh === '）' || isSentenceStopChar(afterText, k))
            ) {
              break;
            }
            k += 1;
          }
          const nextInner = afterText.slice(nextStart, k).trim();
          const topNextInner = extractTopLevelParenText(nextInner);
          const remainingAfterNext =
            k < afterText.length && isSentenceStopChar(afterText, k)
              ? splitTopLevelParenSegments(afterText.slice(k + 1))
              : [];
          return (
            topNextInner.length > 0 &&
            prescriptiveAbDisclaimerPattern.test(topNextInner) &&
            !historicalRefPattern.test(nextInner) &&
            !remainingAfterNext.some((seg) => isPureHistoricalAttributionClause(seg))
          );
        }
        if (!inUnclosedParen && isSubclauseDelimChar(ch)) {
          flushSubclause(i);
          chunkStart = i + 1;
          curSubclauseStart = i + 1;
        }
      }
      flushSubclause(afterText.length);
      return anySubclauseValid();
    };

    const evaluateSingleClusterCaveat = (
      cluster: SpreadCitationCluster,
      boundEnd: number,
    ): boolean => {
      const lo = upperBoundByEnd(segments, cluster.start);
      const overlappingIdxs: number[] = [];
      for (let si = lo; si < segments.length && segments[si]!.start < cluster.end; si += 1) {
        if (segments[si]!.end > cluster.start) {
          overlappingIdxs.push(si);
        }
      }
      if (overlappingIdxs.length === 0) {
        return false;
      }
      const firstCurSegIdx = overlappingIdxs[0]!;
      const segStart = segments[firstCurSegIdx]!.start;
      const lastCurSegIdx = overlappingIdxs[overlappingIdxs.length - 1]!;
      const lastCurSeg = segments[lastCurSegIdx]!;
      const segEnd = Math.min(lastCurSeg.end, boundEnd);
      const beforeText = plainPara.slice(segStart, cluster.start);
      const afterText = plainPara.slice(cluster.end, segEnd);
      const beforeHasUnclosedHistorical = hasUnclosedHistoricalParen(beforeText);

      // [R95-2] Check immediately preceding semicolon segment & immediately following segment
      // for pure historical attribution so prefix/after caveats cannot be laundered across `;` / `；` or trailing tags.
      let prevSemiSegIsHistorical = false;
      if (firstCurSegIdx > 0) {
        let prevIdx = firstCurSegIdx - 1;
        while (prevIdx >= 0 && segments[prevIdx]!.text.trim().length === 0) {
          if (segments[prevIdx]!.endDelim === '|' || segments[prevIdx]!.endDelim === '\n') {
            prevIdx = -1;
            break;
          }
          prevIdx -= 1;
        }
        if (prevIdx >= 0) {
          const prevSeg = segments[prevIdx]!;
          if (
            (prevSeg.endDelim === '；' || prevSeg.endDelim === ';') &&
            isPureHistoricalAttributionClause(prevSeg.text)
          ) {
            prevSemiSegIsHistorical = true;
          } else if (
            prevSeg.endDelim === '\n' &&
            /[：:]\s*$/.test(prevSeg.text) &&
            isPureHistoricalAttributionClause(prevSeg.text.replace(/[：:]\s*$/, ''))
          ) {
            prevSemiSegIsHistorical = true;
          }
        }
      }

      let nextNonEmptySegIdx = -1;
      if (lastCurSeg.endDelim !== '|') {
        let probeIdx = lastCurSegIdx + 1;
        while (
          probeIdx < segments.length &&
          segments[probeIdx]!.end <= boundEnd &&
          segments[probeIdx]!.text.trim().length === 0
        ) {
          if (segments[probeIdx]!.endDelim === '|') {
            probeIdx = segments.length;
            break;
          }
          probeIdx += 1;
        }
        if (probeIdx < segments.length && segments[probeIdx]!.end <= boundEnd) {
          nextNonEmptySegIdx = probeIdx;
        }
      }
      const nextNonEmptySegText =
        nextNonEmptySegIdx !== -1 ? segments[nextNonEmptySegIdx]!.text : null;
      const trailingNextSegIsHistorical =
        nextNonEmptySegText !== null && isPureHistoricalAttributionClause(nextNonEmptySegText);

      const hasSingleClusterTrailingHistorical = (text: string): boolean => {
        if (trailingNextSegIsHistorical) {
          return true;
        }
        if (text.length === 0) {
          return false;
        }
        const matchClose = buildMatchedParenCloseIndices(text);
        const subclauses: Array<{ readonly raw: string; readonly parens: readonly string[] }> = [];
        let parens: string[] = [];
        let curStart = 0;
        let inUnclosedParen = false;
        for (let i = 0; i < text.length; i += 1) {
          const closeIdx = matchClose[i]!;
          if (closeIdx !== -1) {
            parens.push(text.slice(i, closeIdx + 1));
            i = closeIdx;
            continue;
          }
          const ch = text[i]!;
          if (ch === '(' || ch === '（') {
            inUnclosedParen = true;
            continue;
          }
          if (!inUnclosedParen && isSubclauseDelimChar(ch)) {
            subclauses.push({ raw: text.slice(curStart, i), parens });
            parens = [];
            curStart = i + 1;
          }
        }
        subclauses.push({ raw: text.slice(curStart), parens });

        for (let si = 0; si < subclauses.length; si += 1) {
          const sub = subclauses[si]!;
          const subIsComparative =
            si > 0 && crossVersionComparePattern.test(stripDisclaimerOnlyCompare(sub.raw));
          for (let pi = 0; pi < sub.parens.length; pi += 1) {
            const p = sub.parens[pi]!;
            if (
              !subIsComparative &&
              historicalRefPattern.test(p) &&
              !crossVersionComparePattern.test(stripDisclaimerOnlyCompare(p))
            ) {
              return true;
            }
            const innerSegs = splitTopLevelParenSegments(p.slice(1, -1));
            if (innerSegs.some((seg) => isPureHistoricalAttributionClause(seg))) {
              return true;
            }
          }
          if (si === 0) {
            if (
              historicalRefPattern.test(sub.raw) &&
              !crossVersionComparePattern.test(stripDisclaimerOnlyCompare(sub.raw))
            ) {
              return true;
            }
          } else if (isPureHistoricalAttributionClause(sub.raw)) {
            return true;
          }
        }
        return false;
      };

      if (
        (!prevSemiSegIsHistorical &&
          hasValidSingleClusterBeforeCaveat(beforeText) &&
          !hasSingleClusterTrailingHistorical(afterText)) ||
        (!beforeHasUnclosedHistorical &&
          !trailingNextSegIsHistorical &&
          hasValidSingleClusterAfterCaveat(afterText))
      ) {
        return true;
      }
      if (lastCurSeg.endDelim === '|' || nextNonEmptySegIdx === -1) {
        return false;
      }
      const nextSegIdx = nextNonEmptySegIdx;
      const nextSentence = segments[nextSegIdx]!.text;
      const mentionsHistorical = historicalRefPattern.test(nextSentence);
      const analyzeWrappedTail = (
        segText: string,
        afterOffset: number,
      ): {
        readonly cleanForWrappedContinuation: boolean;
        readonly inUnclosedParen: boolean;
        readonly firstStopBeforeTrimEmpty: boolean;
        readonly tailAfterUnclosedTrimEmpty: boolean;
        readonly hasTextAfterStopInUnclosed: boolean;
        readonly hasStopInNestedUnclosed: boolean;
        readonly hasHistoricalInAfter: boolean;
      } => {
        const matchClose = buildMatchedParenCloseIndices(segText);
        let inUnclosedParen = false;
        let nestedUnclosedAfter = false;
        let firstUnclosedBeforeAfter = -1;
        let unclosedParenStart = -1;
        let cleanForWrappedContinuation = true;
        let seenStopInUnclosed = false;
        let seenStopInUnclosedAfter = false;
        let hasTextAfterStopInUnclosed = false;
        let hasStopInNestedUnclosed = false;
        let firstStopBeforeTrimEmpty = false;
        for (let i = 0; i < afterOffset; i += 1) {
          const closeIdx = matchClose[i]!;
          if (closeIdx !== -1 && closeIdx < afterOffset) {
            i = closeIdx;
            continue;
          }
          const ch = segText[i]!;
          if (closeIdx === -1 && (ch === '(' || ch === '（')) {
            if (firstUnclosedBeforeAfter === -1) {
              firstUnclosedBeforeAfter = i;
            }
            inUnclosedParen = true;
            unclosedParenStart = i;
            seenStopInUnclosed = false;
            continue;
          }
          if (inUnclosedParen && isSentenceStopChar(segText, i)) {
            cleanForWrappedContinuation = false;
            if (!seenStopInUnclosed) {
              seenStopInUnclosed = true;
              if (segText.slice(unclosedParenStart + 1, i).trim().length === 0) {
                firstStopBeforeTrimEmpty = true;
              }
            }
          }
        }
        let tailStart = afterOffset;
        for (let i = afterOffset; i < segText.length; i += 1) {
          const closeIdx = matchClose[i]!;
          if (closeIdx !== -1) {
            if (seenStopInUnclosedAfter) {
              hasTextAfterStopInUnclosed = true;
            }
            i = closeIdx;
            continue;
          }
          const ch = segText[i]!;
          if (ch === '(' || ch === '（') {
            if (seenStopInUnclosedAfter) {
              hasTextAfterStopInUnclosed = true;
            }
            if (inUnclosedParen) {
              nestedUnclosedAfter = true;
            }
            inUnclosedParen = true;
            unclosedParenStart = i;
            seenStopInUnclosed = false;
            continue;
          }
          if (inUnclosedParen && isSentenceStopChar(segText, i)) {
            cleanForWrappedContinuation = false;
            if (nestedUnclosedAfter) {
              hasStopInNestedUnclosed = true;
            }
            if (seenStopInUnclosedAfter) {
              hasTextAfterStopInUnclosed = true;
            } else {
              seenStopInUnclosedAfter = true;
            }
            if (!seenStopInUnclosed) {
              seenStopInUnclosed = true;
              if (segText.slice(unclosedParenStart + 1, i).trim().length === 0) {
                firstStopBeforeTrimEmpty = true;
              }
            }
            continue;
          }
          if (seenStopInUnclosedAfter && !/\s/.test(ch)) {
            hasTextAfterStopInUnclosed = true;
          }
          if (!inUnclosedParen && isSubclauseDelimChar(ch)) {
            tailStart = i + 1;
          }
        }
        if (cleanForWrappedContinuation && historicalRefPattern.test(segText.slice(tailStart))) {
          cleanForWrappedContinuation = false;
        }
        const hasHistoricalBeforeInUnclosed =
          firstUnclosedBeforeAfter !== -1 &&
          historicalRefPattern.test(segText.slice(firstUnclosedBeforeAfter + 1, afterOffset));
        if (hasHistoricalBeforeInUnclosed) {
          cleanForWrappedContinuation = false;
        }
        const tailAfterUnclosedTrimEmpty =
          inUnclosedParen && segText.slice(unclosedParenStart + 1).trim().length === 0;
        const hasHistoricalInAfter =
          hasHistoricalBeforeInUnclosed || historicalRefPattern.test(segText.slice(afterOffset));
        return {
          cleanForWrappedContinuation,
          inUnclosedParen,
          firstStopBeforeTrimEmpty,
          tailAfterUnclosedTrimEmpty,
          hasTextAfterStopInUnclosed,
          hasStopInNestedUnclosed,
          hasHistoricalInAfter,
        };
      };
      const wrappedTail =
        lastCurSeg.endDelim === '\n'
          ? analyzeWrappedTail(plainPara.slice(segStart, segEnd), cluster.end - segStart)
          : null;
      const isWrappedContinuation =
        !beforeHasUnclosedHistorical &&
        wrappedTail !== null &&
        nextSegIdx === lastCurSegIdx + 1 &&
        /[，,、：:（(]\s*$/.test(lastCurSeg.text) &&
        !mentionsHistorical &&
        wrappedTail.cleanForWrappedContinuation;
      const isUnclosedWrappedBlocked =
        wrappedTail !== null &&
        wrappedTail.inUnclosedParen &&
        (wrappedTail.hasHistoricalInAfter ||
          wrappedTail.firstStopBeforeTrimEmpty ||
          wrappedTail.hasTextAfterStopInUnclosed ||
          wrappedTail.hasStopInNestedUnclosed ||
          (wrappedTail.tailAfterUnclosedTrimEmpty && nextSegIdx > lastCurSegIdx + 1));
      const isPrescriptiveAbDisclaimer =
        !beforeHasUnclosedHistorical &&
        !isUnclosedWrappedBlocked &&
        prescriptiveAbDisclaimerPattern.test(nextSentence) &&
        !mentionsHistorical;
      return (
        (isWrappedContinuation && positiveCaveatPattern.test(nextSentence)) ||
        isPrescriptiveAbDisclaimer
      );
    };

    const hasMultipleClusters = clusters.length > 1;
    let multiClauseDelims: Array<{ readonly start: number; readonly end: number }> | null = null;
    let paraMatchedOpenByClose: Int32Array | null = null;
    const getParaMatchedOpenByClose = (): Int32Array => {
      if (paraMatchedOpenByClose === null) {
        paraMatchedOpenByClose = buildMatchedParenOpenIndices(plainPara);
      }
      return paraMatchedOpenByClose;
    };
    const evaluateMultiClusterCaveat = (
      boundStart: number,
      boundEnd: number,
      cluster: SpreadCitationCluster,
      prevCluster: SpreadCitationCluster | null,
      nextCluster: SpreadCitationCluster | null,
    ): boolean => {
      if (multiClauseDelims === null) {
        multiClauseDelims = [];
        for (const dm of plainPara.matchAll(multiClauseDelimPattern)) {
          const dStart = dm.index ?? 0;
          multiClauseDelims.push({ start: dStart, end: dStart + dm[0].length });
        }
      }
      const beforeLimit = Math.max(boundStart, cluster.start - 120);
      const afterLimit = Math.min(boundEnd, cluster.end + 120);
      let atomStart = beforeLimit;
      let atomEnd = afterLimit;

      const prevMultiDelimIdx = upperBoundByEnd(multiClauseDelims, cluster.start);
      if (prevMultiDelimIdx > 0 && multiClauseDelims[prevMultiDelimIdx - 1]!.end > atomStart) {
        atomStart = multiClauseDelims[prevMultiDelimIdx - 1]!.end;
      }

      const nextMultiDelimIdx = lowerBoundByStart(multiClauseDelims, cluster.end);
      if (
        nextMultiDelimIdx < multiClauseDelims.length &&
        multiClauseDelims[nextMultiDelimIdx]!.start < atomEnd
      ) {
        atomEnd = multiClauseDelims[nextMultiDelimIdx]!.start;
      }

      const beforeAtom =
        prevCluster !== null && prevCluster.end > atomStart
          ? ''
          : plainPara.slice(atomStart, cluster.start);

      const rawAfterAtom =
        nextCluster !== null && nextCluster.start < atomEnd
          ? ''
          : plainPara.slice(cluster.end, atomEnd);

      let beforeAtomValid = isValidPlainCaveatAtom(beforeAtom);
      if (beforeAtomValid && atomStart > boundStart) {
        const minLeadStart =
          prevCluster !== null && prevCluster.end > boundStart ? prevCluster.end : boundStart;
        let leadStart = minLeadStart;
        let sentenceSubStart = minLeadStart;
        const leadSubclauses: string[] = [];
        let openParenDepth = 0;
        let prevSemiPureHistorical = false;
        for (let idx = minLeadStart; idx < atomStart; idx += 1) {
          const ch = plainPara[idx]!;
          if (ch === '|') {
            leadStart = idx + 1;
            sentenceSubStart = idx + 1;
            leadSubclauses.length = 0;
            openParenDepth = 0;
            prevSemiPureHistorical = false;
            continue;
          }
          if (ch === '\n') {
            const endedLine = plainPara.slice(sentenceSubStart, idx);
            prevSemiPureHistorical =
              openParenDepth === 0 &&
              /[：:]\s*$/.test(endedLine) &&
              isPureHistoricalAttributionClause(endedLine.replace(/[：:]\s*$/, ''));
            leadStart = idx + 1;
            sentenceSubStart = idx + 1;
            leadSubclauses.length = 0;
            openParenDepth = 0;
            continue;
          }
          if (ch === '(' || ch === '（') {
            openParenDepth += 1;
            continue;
          }
          if (ch === ')' || ch === '）') {
            if (openParenDepth > 0) {
              openParenDepth -= 1;
            }
            continue;
          }
          if (openParenDepth === 0 && isSentenceStopChar(plainPara, idx)) {
            if (ch === '；' || ch === ';') {
              const endedSeg = plainPara.slice(sentenceSubStart, idx);
              prevSemiPureHistorical = isPureHistoricalAttributionClause(endedSeg);
            } else {
              prevSemiPureHistorical = false;
            }
            leadStart = idx + 1;
            sentenceSubStart = idx + 1;
            leadSubclauses.length = 0;
            continue;
          }
          if (openParenDepth === 0 && isSubclauseDelimChar(ch)) {
            leadSubclauses.push(plainPara.slice(sentenceSubStart, idx));
            leadStart = idx + 1;
            sentenceSubStart = idx + 1;
            prevSemiPureHistorical = false;
          }
        }
        if (
          prevSemiPureHistorical ||
          (leadStart < atomStart &&
            historicalRefPattern.test(plainPara.slice(leadStart, cluster.start))) ||
          leadSubclauses.some(
            (sub) =>
              isPureHistoricalAttributionClause(sub) || hasSmuggledHistoricalAttributionParen(sub),
          )
        ) {
          beforeAtomValid = false;
        }
      }

      const hasTrailingHistoricalModifier = (trailStart: number): boolean => {
        const maxTrailEnd =
          nextCluster !== null ? Math.min(boundEnd, nextCluster.start) : boundEnd;
        if (trailStart >= maxTrailEnd) {
          return false;
        }
        const matchedOpenByClose = getParaMatchedOpenByClose();
        const scanModifierSegment = (
          segStart: number,
        ): {
          readonly end: number;
          readonly stopKind: 'stop' | 'delim' | 'balancedClose';
        } => {
          let depth = 0;
          for (let idx = segStart; idx < maxTrailEnd; idx += 1) {
            const ch = plainPara[idx]!;
            if (ch === '\n' || ch === '|') {
              return { end: idx, stopKind: 'stop' };
            }
            if (ch === '(' || ch === '（') {
              depth += 1;
              continue;
            }
            if (ch === ')' || ch === '）') {
              if (depth === 0) {
                const matchedOpen = matchedOpenByClose[idx]!;
                if (matchedOpen !== -1 && matchedOpen >= boundStart && matchedOpen < segStart) {
                  return { end: idx, stopKind: 'balancedClose' };
                }
                continue;
              }
              depth -= 1;
              continue;
            }
            if (depth === 0 && isSentenceStopChar(plainPara, idx)) {
              return { end: idx, stopKind: 'stop' };
            }
            if (depth === 0 && isSubclauseDelimChar(ch)) {
              return { end: idx, stopKind: 'delim' };
            }
          }
          return { end: maxTrailEnd, stopKind: 'stop' };
        };

        const firstScan = scanModifierSegment(trailStart);
        if (firstScan.end > trailStart) {
          const firstText = plainPara.slice(trailStart, firstScan.end);
          if (
            (historicalRefPattern.test(firstText) &&
              !crossVersionComparePattern.test(stripDisclaimerOnlyCompare(firstText))) ||
            hasSmuggledHistoricalAttributionParen(firstText)
          ) {
            return true;
          }
        }

        let cursor = firstScan.end;
        let stopKind = firstScan.stopKind;
        while (cursor < maxTrailEnd && (stopKind === 'balancedClose' || stopKind === 'delim')) {
          if (stopKind === 'balancedClose') {
            let afterCloseIdx = cursor + 1;
            while (afterCloseIdx < maxTrailEnd) {
              const ch = plainPara[afterCloseIdx]!;
              if (ch === ' ' || ch === '\t' || ch === '\u00a0') {
                afterCloseIdx += 1;
                continue;
              }
              if (ch === ')' || ch === '）') {
                const nextMatchedOpen = matchedOpenByClose[afterCloseIdx]!;
                if (
                  nextMatchedOpen !== -1 &&
                  nextMatchedOpen >= boundStart &&
                  nextMatchedOpen < afterCloseIdx
                ) {
                  afterCloseIdx += 1;
                  continue;
                }
              }
              break;
            }
            if (afterCloseIdx >= maxTrailEnd) {
              return false;
            }
            const afterCh = plainPara[afterCloseIdx]!;
            if (
              afterCh === '\n' ||
              afterCh === '|' ||
              isSentenceStopChar(plainPara, afterCloseIdx)
            ) {
              cursor = afterCloseIdx;
              stopKind = 'stop';
              break;
            }
            if (isSubclauseDelimChar(afterCh)) {
              cursor = afterCloseIdx;
              stopKind = 'delim';
              continue;
            }
            const startedAtUnpairedClose = afterCh === ')' || afterCh === '）';
            const postScan = scanModifierSegment(afterCloseIdx);
            if (postScan.end > afterCloseIdx) {
              const postText = plainPara.slice(afterCloseIdx, postScan.end);
              if (
                (startedAtUnpairedClose &&
                  historicalRefPattern.test(postText) &&
                  !crossVersionComparePattern.test(stripDisclaimerOnlyCompare(postText))) ||
                isPureHistoricalAttributionClause(postText) ||
                hasSmuggledHistoricalAttributionParen(postText)
              ) {
                return true;
              }
            }
            cursor = postScan.end;
            stopKind = postScan.stopKind;
            continue;
          }

          const nextSubStart = cursor + 1;
          const nextScan = scanModifierSegment(nextSubStart);
          if (nextScan.end > nextSubStart) {
            const nextSubText = plainPara.slice(nextSubStart, nextScan.end);
            if (
              isPureHistoricalAttributionClause(nextSubText) ||
              hasSmuggledHistoricalAttributionParen(nextSubText)
            ) {
              return true;
            }
          }
          cursor = nextScan.end;
          stopKind = nextScan.stopKind;
        }
        if (stopKind === 'stop' && cursor < maxTrailEnd) {
          const stopCh = plainPara[cursor]!;
          if (
            stopCh === '；' ||
            stopCh === ';' ||
            stopCh === '。' ||
            (stopCh === '.' && isSentenceDotDelimiter(plainPara, cursor))
          ) {
            let nextStart = cursor + 1;
            while (nextStart < maxTrailEnd && /\s/.test(plainPara[nextStart]!)) {
              nextStart += 1;
            }
            if (nextStart < maxTrailEnd) {
              let nextDepth = 0;
              let nextEnd = maxTrailEnd;
              let endedAtSentenceBoundary =
                nextCluster === null || nextCluster.start >= boundEnd;
              for (let idx = nextStart; idx < maxTrailEnd; idx += 1) {
                const ch = plainPara[idx]!;
                if (ch === '\n' || ch === '|') {
                  nextEnd = idx;
                  endedAtSentenceBoundary = true;
                  break;
                }
                if (ch === '(' || ch === '（') {
                  nextDepth += 1;
                  continue;
                }
                if (ch === ')' || ch === '）') {
                  if (nextDepth > 0) {
                    nextDepth -= 1;
                  }
                  continue;
                }
                if (nextDepth === 0 && isSentenceStopChar(plainPara, idx)) {
                  nextEnd = idx;
                  endedAtSentenceBoundary = true;
                  break;
                }
              }
              if (
                endedAtSentenceBoundary &&
                nextEnd > nextStart &&
                isPureHistoricalAttributionClause(plainPara.slice(nextStart, nextEnd))
              ) {
                return true;
              }
            }
          }
        }
        return false;
      };

      const rawAfterHasHistorical =
        historicalRefPattern.test(rawAfterAtom) &&
        !crossVersionComparePattern.test(stripDisclaimerOnlyCompare(rawAfterAtom));
      if (
        (beforeAtomValid && !rawAfterHasHistorical && !hasTrailingHistoricalModifier(atomEnd)) ||
        (isValidPlainCaveatAtom(rawAfterAtom) && !hasTrailingHistoricalModifier(atomEnd))
      ) {
        return true;
      }

      if (
        (nextCluster === null || nextCluster.start >= atomEnd) &&
        trailingSameRunGapPattern.test(rawAfterAtom)
      ) {
        const parenLimit = Math.min(
          boundEnd,
          atomEnd + 120,
          nextCluster !== null ? nextCluster.start : boundEnd,
        );
        const candidateParen = extractAttachedParen(plainPara, atomEnd, parenLimit);
        if (isValidAttachedParenCaveat(candidateParen)) {
          let parenStart = atomEnd;
          while (
            parenStart < parenLimit &&
            (plainPara[parenStart] === ' ' ||
              plainPara[parenStart] === '\t' ||
              plainPara[parenStart] === '\u00a0')
          ) {
            parenStart += 1;
          }
          if (!hasTrailingHistoricalModifier(parenStart + candidateParen.length)) {
            return true;
          }
        }
      }

      return false;
    };

    const paraHasNegatedCaveat = negatedCaveatPattern.test(normalizeSpaceRuns(plainPara));
    let paraHasPositiveProof: boolean | null = null;
    const lowRecognizedMetricKeys = new Set<string>();
    for (let li = 0; li < paraCitations.length; li += 1) {
      const other = paraCitations[li]!;
      if (!other.isHighVariance && recognizedSpreadPrefixes.has(other.rawPrefix)) {
        lowRecognizedMetricKeys.add(other.metricKey);
      }
    }

    for (let idx = 0; idx < paraCitations.length; idx += 1) {
      const c = paraCitations[idx]!;
      if (!c.isHighVariance) {
        continue;
      }
      const clusterIdx = clusterIdxByCitation[idx]!;
      const cluster = clusters[clusterIdx]!;
      let hasPositiveCaveat: boolean;
      if (hasPipe) {
        const pipeBefore = plainPara.lastIndexOf('|', cluster.start);
        const cellStart = pipeBefore === -1 ? 0 : pipeBefore + 1;
        const pipeAfter = plainPara.indexOf('|', cluster.end);
        const cellEnd = pipeAfter === -1 ? plainPara.length : pipeAfter;
        const prevClusterInCell =
          clusterIdx > 0 && clusters[clusterIdx - 1]!.start >= cellStart
            ? clusters[clusterIdx - 1]!
            : null;
        const nextClusterInCell =
          clusterIdx + 1 < clusters.length && clusters[clusterIdx + 1]!.end <= cellEnd
            ? clusters[clusterIdx + 1]!
            : null;
        if (prevClusterInCell !== null || nextClusterInCell !== null) {
          hasPositiveCaveat = evaluateMultiClusterCaveat(
            cellStart,
            cellEnd,
            cluster,
            prevClusterInCell,
            nextClusterInCell,
          );
        } else {
          hasPositiveCaveat = evaluateSingleClusterCaveat(cluster, cellEnd);
        }
      } else if (hasMultipleClusters) {
        const prevCluster = clusterIdx > 0 ? clusters[clusterIdx - 1]! : null;
        const nextCluster = clusterIdx + 1 < clusters.length ? clusters[clusterIdx + 1]! : null;
        hasPositiveCaveat = evaluateMultiClusterCaveat(
          0,
          plainPara.length,
          cluster,
          prevCluster,
          nextCluster,
        );
      } else {
        hasPositiveCaveat = evaluateSingleClusterCaveat(cluster, plainPara.length);
      }

      if (paraHasNegatedCaveat || !hasPositiveCaveat) {
        errors.push(
          `High-variance citation (${c.raw} > ${c.thresholdPct}%) must explicitly disclose positive A/B or 高方差 caveat in the same paragraph`,
        );
        continue;
      }

      const hasMixedLowAndHighForCur =
        recognizedSpreadPrefixes.has(c.rawPrefix) && lowRecognizedMetricKeys.has(c.metricKey);
      let hasPositiveProof: boolean;
      if (hasMixedLowAndHighForCur) {
        const includedTexts: string[] = [];
        for (let si = 0; si < segments.length; si += 1) {
          const seg = segments[si]!;
          const containsCurCitation = seg.end > c.start && seg.start < c.end;
          const hasOwnLowCitation = paraCitations.some(
            (other) =>
              !other.isHighVariance &&
              recognizedSpreadPrefixes.has(other.rawPrefix) &&
              other.metricKey === c.metricKey &&
              seg.end > other.start &&
              seg.start < other.end,
          );
          const hasOwnHighCitation = paraCitations.some(
            (other) => other.isHighVariance && seg.end > other.start && seg.start < other.end,
          );
          const hasCrossVersionCompare =
            crossVersionComparePattern.test(seg.text) ||
            historicalRefPattern.test(seg.text) ||
            commitHashRefPattern.test(seg.text);
          if (
            containsCurCitation ||
            hasOwnHighCitation ||
            !hasOwnLowCitation ||
            hasCrossVersionCompare
          ) {
            includedTexts.push(seg.text);
          }
        }
        hasPositiveProof = positiveProofClaimPattern.test(
          normalizeSpaceRuns(includedTexts.join(' ; ')),
        );
      } else {
        if (paraHasPositiveProof === null) {
          paraHasPositiveProof = positiveProofClaimPattern.test(normalizeSpaceRuns(plainPara));
        }
        hasPositiveProof = paraHasPositiveProof;
      }

      if (hasPositiveProof) {
        errors.push(
          `High-variance citation (${c.raw} > ${c.thresholdPct}%) cannot make an affirmative optimization/regression proof claim even when mentioning 高方差`,
        );
      }
    }
  }
  if (spreadCitationCount === 0) {
    errors.push('Missing explicit multi-run spreadRatio citation (`spreadRatio = X.X%`)');
  }

  return {
    ok: errors.length === 0,
    errors,
    cardPoolRatio,
    linkedPngs,
    maxCitedSpreadPct,
  };
}
