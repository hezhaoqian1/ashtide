/// <reference path="./node-env.d.ts" />
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TurretId } from '../../src/data/types.ts';
import { LIVE_CARD_POOL_COUNTS, PLAYTEST_TURRET_IDS, isSupportedPlaytestTurret } from './meta-seed.ts';
import { DEFAULT_PLAYTEST_PORT, DEFAULT_TMP_ROOT } from './process-manager.ts';
import {
  DEFAULT_NORMAL_MAX_FRAMES,
  DEFAULT_STRESS_MAX_FRAMES,
  DEFAULT_STRESS_WARMUP_FRAMES,
  collectDeterminismExpectedOptionMismatches,
  normalizeRunOptions,
  resolveEffectiveDeterminismExpectedOptions,
  runDeterminismVerification,
  runPlaytest,
  validateDeterminismObservedCombatExecution,
  type DeterminismExpectedOptions,
} from './runner.ts';
import {
  compareDeterminism,
  evaluateComparableMultiRunSpread,
  evaluatePolicyPairGate,
  isUint32Seed,
  isValidTimerResolutionMs,
  resolveComparableSpreadThresholds,
  roundMetric,
  validateCoreSingleRunProvenance,
  validateOutcomeHpBounds,
  validateSimActiveCombatFrameWorkMs,
  validateThrottleAndRedlineConsistency,
  type ComparableMultiRunSpreadOptions,
  type ComparableMultiRunSpreadResult,
  type ComparableSpreadThresholds,
  type MultiRunSpreadEvaluation,
} from './stats.ts';
import type {
  BotPolicyName,
  ChromeFramePace,
  DeterminismMismatch,
  DeterminismVerificationReport,
  PlaytestMode,
  PlaytestRunOptions,
  PlaytestRunReport,
  PolicyPairGateEvaluation,
} from './types.ts';

export interface ParsedCliArgs {
  readonly help: boolean;
  readonly turret: TurretId;
  readonly seed: number;
  readonly mode: PlaytestMode;
  readonly policy: BotPolicyName;
  readonly noHitstop?: boolean;
  readonly unlockAllCards: boolean;
  readonly startTide?: number;
  readonly comparePair?: {
    readonly dumbPath: string;
    readonly tacticalPath: string;
  };
  readonly checkSpread?: readonly string[];
  readonly allowTimeout: boolean;
  readonly maxFrames?: number;
  readonly warmupFrames?: number;
  readonly ticksPerFrame: number;
  readonly pace?: ChromeFramePace;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly dpr: number;
  readonly mobile: boolean;
  readonly screenshotDir?: string;
  readonly outPath?: string;
  readonly verifyDeterminism: boolean;
  readonly port: number;
  readonly chromePath?: string;
  readonly tmpRoot: string;
}

export interface RunValidationOptions {
  readonly allowTimeout?: boolean;
  readonly allowUnrecognizedEntities?: boolean;
  readonly allowDirty?: boolean;
  readonly enforcePerfByTideSum?: boolean;
}

export interface CliDeterminismValidationOptions extends RunValidationOptions {
  readonly expectedOptions?: DeterminismExpectedOptions;
}

export interface RunValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export function formatCliUsage(): string {
  const turrets = PLAYTEST_TURRET_IDS.join('|');
  const {
    baseCardCount,
    starterBaseCardCount,
    expansionCardCount,
    defaultPoolSize,
    fullPoolSize,
  } = LIVE_CARD_POOL_COUNTS;
  return [
    'Ashtide Automated Headless-Chrome CDP Playtest Bot',
    '',
    'Usage:',
    '  node tools/playtest/cli.ts [options]',
    '',
    'Options:',
    `  --turret=<${turrets}>   Turret to equip via checksummed localStorage (default: ashrain; --mode=stress always uses autocannon)`,
    '  --seed=<uint32>                Run seed query param (default: 20261129)',
    '  --mode=<normal|stress>         Playtest mode (default: normal; stress loads ?stress=200)',
    '  --policy=<tactical|dumb>       Bot policy: tactical (Redline/card-aware) or dumb (nearest/no-shift/slot-0) (default: tactical)',
    '  --no-hitstop                   Append &nohitstop=1 in stress mode (default: on in stress, off in normal)',
    '  --hitstop                      Keep hitstop enabled in stress mode (overrides stress default)',
    `  --unlock-all-cards             Unlock all ${baseCardCount} base meta cards -> ${fullPoolSize}/${fullPoolSize} live pool (default: ${starterBaseCardCount} starter base + ${expansionCardCount} expansion = ${defaultPoolSize}/${fullPoolSize} pool)`,
    '  --start-tide=<2..20>           Jump-start normal mode at ?tide=<N> (incompatible with --mode=stress)',
    '  --compare-pair <dumb> <tact>   Evaluate cross-policy pair gate between two saved JSON reports',
    '  --check-spread <r1> <r2> [...] Evaluate multi-run combatWork p50 spread across 2+ saved JSON reports',
    '  --allow-timeout                Do not fail CLI exit code on normal-mode timeout outcome',
    `  --max-frames=<int>             Max measured frames (default: ${DEFAULT_NORMAL_MAX_FRAMES} normal, ${DEFAULT_STRESS_MAX_FRAMES} stress)`,
    `  --warmup-frames=<int>          Unmeasured warmup frames (default: 0 normal, ${DEFAULT_STRESS_WARMUP_FRAMES} stress)`,
    '  --ticks-per-frame=<1..3>       Virtual ticks per rAF frame (default: 1)',
    '  --pace=<fast|uncapped|vsync>   Chrome rAF pacing (default: fast normal, uncapped stress)',
    '  --viewport=<WxH>               Viewport dimensions (default: 1280x720; 390x844 with --mobile)',
    '  --dpr=<number>                 Device scale factor 0.5..4 (default: 1; 3 with --mobile)',
    '  --mobile[=<true|false>]        Enable CDP mobile viewport, touch & Android UA emulation (default: false; defaults viewport to 390x844 and dpr to 3)',
    '  --screenshot-dir=<dir>         Directory to save key-moment PNG screenshots',
    '  --out=<json-path>              Write structured JSON report to file',
    '  --verify-determinism           Run two isolated Chrome sessions & assert identical gameplay',
    `  --port=<int>                   Vite dev server port (default: ${DEFAULT_PLAYTEST_PORT})`,
    '  --chrome-path=<path>           Explicit Chrome executable path',
    `  --tmp-root=<dir>               Temp profile root (default: ${DEFAULT_TMP_ROOT})`,
    '  --help                         Show this message',
  ].join('\n');
}

function printUsage(): void {
  console.log(formatCliUsage());
}

function parseUint32Arg(flag: string, rawValue: string): number {
  if (!/^\d+$/.test(rawValue)) {
    throw new Error(`Invalid ${flag} value "${rawValue}": expected unsigned 32-bit integer`);
  }
  const num = Number(rawValue);
  if (!isUint32Seed(num)) {
    throw new Error(`Invalid ${flag} value "${rawValue}": out of uint32 range`);
  }
  return num >>> 0;
}

function parseIntRangeArg(flag: string, rawValue: string, min: number, max: number): number {
  if (!/^\d+$/.test(rawValue)) {
    throw new Error(`Invalid ${flag} value "${rawValue}": expected integer in [${min}, ${max}]`);
  }
  const num = Number(rawValue);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Invalid ${flag} value "${rawValue}": expected integer in [${min}, ${max}]`);
  }
  return num;
}

function parseViewportArg(rawValue: string): { readonly width: number; readonly height: number } {
  const match = /^(\d+)[xX](\d+)$/.exec(rawValue);
  if (!match || typeof match[1] !== 'string' || typeof match[2] !== 'string') {
    throw new Error(`Invalid --viewport="${rawValue}": expected format WxH (e.g. 1280x720)`);
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 320 ||
    width > 7680 ||
    height < 240 ||
    height > 4320
  ) {
    throw new Error(
      `Invalid --viewport="${rawValue}": width must be 320..7680 and height must be 240..4320`,
    );
  }
  return { width, height };
}

function parseDprArg(rawValue: string): number {
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num < 0.5 || num > 4) {
    throw new Error(`Invalid --dpr="${rawValue}": expected finite number in [0.5, 4]`);
  }
  return num;
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  let help = false;
  let turret: TurretId = 'ashrain';
  let seed = 20261129;
  let mode: PlaytestMode = 'normal';
  let policy: BotPolicyName = 'tactical';
  let noHitstop: boolean | undefined;
  let unlockAllCards = false;
  let startTide: number | undefined;
  let comparePair: { readonly dumbPath: string; readonly tacticalPath: string } | undefined;
  let checkSpread: readonly string[] | undefined;
  let allowTimeout = false;
  let maxFrames: number | undefined;
  let warmupFrames: number | undefined;
  let ticksPerFrame = 1;
  let pace: ChromeFramePace | undefined;
  let viewportWidth = 1280;
  let viewportHeight = 720;
  let dpr = 1;
  let mobile = false;
  let explicitViewport = false;
  let explicitDpr = false;
  let screenshotDir: string | undefined;
  let outPath: string | undefined;
  let verifyDeterminism = false;
  let port = DEFAULT_PLAYTEST_PORT;
  let chromePath: string | undefined;
  let tmpRoot = DEFAULT_TMP_ROOT;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--verify-determinism') {
      verifyDeterminism = true;
      continue;
    }
    if (arg === '--no-hitstop') {
      noHitstop = true;
      continue;
    }
    if (arg === '--hitstop') {
      noHitstop = false;
      continue;
    }
    if (arg === '--allow-timeout') {
      allowTimeout = true;
      continue;
    }
    if (arg === '--unlock-all-cards') {
      unlockAllCards = true;
      continue;
    }
    if (arg === '--mobile') {
      const next = argv[i + 1];
      if (next === 'true' || next === 'false') {
        mobile = next === 'true';
        i += 1;
      } else {
        mobile = true;
      }
      continue;
    }
    if (arg === '--compare-pair') {
      const dumbArg = argv[i + 1];
      const tactArg = argv[i + 2];
      if (
        dumbArg === undefined ||
        tactArg === undefined ||
        dumbArg.trim().length === 0 ||
        tactArg.trim().length === 0 ||
        dumbArg.startsWith('--') ||
        tactArg.startsWith('--')
      ) {
        throw new Error('Missing two file paths for --compare-pair <dumb.json> <tactical.json>');
      }
      comparePair = {
        dumbPath: dumbArg.trim(),
        tacticalPath: tactArg.trim(),
      };
      i += 2;
      continue;
    }
    if (arg === '--check-spread') {
      const paths: string[] = [];
      while (i + 1 < argv.length) {
        const next = argv[i + 1]!;
        if (next.startsWith('--')) {
          break;
        }
        const trimmed = next.trim();
        if (trimmed.length === 0) {
          throw new Error(
            'Missing at least two file paths for --check-spread <r1.json> <r2.json> [r3.json ...]',
          );
        }
        paths.push(trimmed);
        i += 1;
      }
      if (paths.length < 2) {
        throw new Error(
          'Missing at least two file paths for --check-spread <r1.json> <r2.json> [r3.json ...]',
        );
      }
      checkSpread = paths;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const rawValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = (): string => {
      if (rawValue === undefined || rawValue.trim().length === 0) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (eqIdx < 0) {
        if (rawValue.startsWith('--')) {
          throw new Error(`Missing value for flag ${flag} (got next flag "${rawValue}")`);
        }
        i += 1;
      }
      return rawValue;
    };

    switch (flag) {
      case '--turret': {
        const val = consumeValue().trim();
        if (!isSupportedPlaytestTurret(val)) {
          throw new Error(
            `Unknown --turret="${val}". Supported: ${PLAYTEST_TURRET_IDS.join(', ')}`,
          );
        }
        turret = val;
        break;
      }
      case '--seed': {
        seed = parseUint32Arg('--seed', consumeValue().trim());
        break;
      }
      case '--start-tide': {
        startTide = parseIntRangeArg('--start-tide', consumeValue().trim(), 2, 20);
        break;
      }
      case '--mode': {
        const val = consumeValue().trim();
        if (val !== 'normal' && val !== 'stress') {
          throw new Error(`Invalid --mode="${val}". Expected "normal" or "stress".`);
        }
        mode = val;
        break;
      }
      case '--policy': {
        const val = consumeValue().trim();
        if (val !== 'tactical' && val !== 'dumb') {
          throw new Error(`Invalid --policy="${val}". Expected "tactical" or "dumb".`);
        }
        policy = val;
        break;
      }
      case '--max-frames': {
        maxFrames = parseIntRangeArg('--max-frames', consumeValue().trim(), 1, 500_000);
        break;
      }
      case '--warmup-frames': {
        warmupFrames = parseIntRangeArg('--warmup-frames', consumeValue().trim(), 0, 100_000);
        break;
      }
      case '--ticks-per-frame': {
        ticksPerFrame = parseIntRangeArg('--ticks-per-frame', consumeValue().trim(), 1, 3);
        break;
      }
      case '--pace': {
        const val = consumeValue().trim();
        if (val !== 'fast' && val !== 'uncapped' && val !== 'vsync') {
          throw new Error(`Invalid --pace="${val}". Expected "fast", "uncapped", or "vsync".`);
        }
        pace = val;
        break;
      }
      case '--viewport': {
        const vp = parseViewportArg(consumeValue().trim());
        viewportWidth = vp.width;
        viewportHeight = vp.height;
        explicitViewport = true;
        break;
      }
      case '--dpr': {
        dpr = parseDprArg(consumeValue().trim());
        explicitDpr = true;
        break;
      }
      case '--mobile': {
        const val = consumeValue().trim();
        if (val !== 'true' && val !== 'false') {
          throw new Error(`Invalid --mobile="${val}". Expected "true" or "false".`);
        }
        mobile = val === 'true';
        break;
      }
      case '--screenshot-dir': {
        screenshotDir = resolve(consumeValue());
        break;
      }
      case '--out': {
        outPath = resolve(consumeValue());
        break;
      }
      case '--port': {
        port = parseIntRangeArg('--port', consumeValue().trim(), 0, 65_535);
        break;
      }
      case '--chrome-path': {
        chromePath = resolve(consumeValue());
        break;
      }
      case '--tmp-root': {
        tmpRoot = resolve(consumeValue());
        break;
      }
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (startTide !== undefined && mode === 'stress') {
    throw new Error(
      '--start-tide cannot be combined with --mode=stress (AshtideScene ignores ?tide when ?stress is active)',
    );
  }
  if (noHitstop === true && mode === 'normal') {
    throw new Error(
      '--no-hitstop cannot be combined with --mode=normal (AshtideScene ignores ?nohitstop in normal mode)',
    );
  }
  // [R67-4] Apply standard mobile portrait viewport & DPR defaults when --mobile is active unless explicitly overridden
  if (mobile) {
    if (!explicitViewport) {
      viewportWidth = 390;
      viewportHeight = 844;
    }
    if (!explicitDpr) {
      dpr = 3;
    }
  }

  return {
    help,
    turret,
    seed,
    mode,
    policy,
    ...(noHitstop !== undefined ? { noHitstop } : {}),
    unlockAllCards,
    ...(startTide !== undefined ? { startTide } : {}),
    ...(comparePair !== undefined ? { comparePair } : {}),
    ...(checkSpread !== undefined ? { checkSpread } : {}),
    allowTimeout,
    ...(maxFrames !== undefined ? { maxFrames } : {}),
    ...(warmupFrames !== undefined ? { warmupFrames } : {}),
    ticksPerFrame,
    ...(pace !== undefined ? { pace } : {}),
    viewportWidth,
    viewportHeight,
    dpr,
    mobile,
    ...(screenshotDir !== undefined ? { screenshotDir } : {}),
    ...(outPath !== undefined ? { outPath } : {}),
    verifyDeterminism,
    port,
    ...(chromePath !== undefined ? { chromePath } : {}),
    tmpRoot,
  };
}

/**
 * Validates hard QA invariants on a completed run report:
 * - Meta save loaded with status `"ok"` and confirmed requested turret (in normal mode)
 * - Valid mode/noHitstop/outcome/stressTargetCount, `noHitstop => hitstopFrozenFrames === 0`,
 *   terminal `combatFrames > 0`, and `screenshotsEnabled === false` leak guards
 * - Valid outcome HP bounds (`maxHp > 0`, `0 <= finalHp <= maxHp`, victory `> 0`, defeat `=== 0`)
 * - Reported telemetry seed strictly equals requested seed (never null / silent fallback)
 * - Normal-mode outcome is not `"timeout"` unless `allowTimeout: true`
 * - Zero unrecognized ashling kinds / offered card IDs unless `allowUnrecognizedEntities: true`
 * - Zero captured runtime/console errors
 * - Every captured screenshot meets `MIN_VALID_SCREENSHOT_BYTES` (rejects blank/corrupt PNGs)
 */
interface RunValidationWithSanitized {
  readonly validation: RunValidationResult;
  readonly sanitizedReport: PlaytestRunReport | null;
}

export function validateRunReport(
  label: string,
  report: PlaytestRunReport,
  options?: RunValidationOptions,
): RunValidationResult {
  return validateRunReportWithSanitized(label, report, options).validation;
}

function validateRunReportWithSanitized(
  label: string,
  report: PlaytestRunReport,
  options?: RunValidationOptions,
): RunValidationWithSanitized {
  const safeLabel = safeScalarString(label);
  if (!isSafePlainRecord(report)) {
    const kind =
      report === null
        ? 'null'
        : isLiveProxyObjectSafe(report)
          ? 'proxy'
          : safeIsArray(report)
            ? 'array'
            : typeof report;
    return {
      validation: {
        ok: false,
        errors: [`[${safeLabel}] Invalid report object (got ${kind})`],
      },
      sanitizedReport: null,
    };
  }
  const optRec = isSafePlainRecord(options) ? options : null;
  const allowTimeout = optRec !== null && readOwnRecordProp(optRec, 'allowTimeout') === true;
  const allowDirty = optRec !== null && readOwnRecordProp(optRec, 'allowDirty') === true;
  const allowUnrecognizedEntities =
    optRec !== null && readOwnRecordProp(optRec, 'allowUnrecognizedEntities') === true;
  const rawEnforcePerfByTideSum =
    optRec !== null ? readOwnRecordProp(optRec, 'enforcePerfByTideSum') : undefined;
  const enforcePerfByTideSum =
    typeof rawEnforcePerfByTideSum === 'boolean' ? rawEnforcePerfByTideSum : true;
  const reportRecord = report;
  const rawGameplayProp = readOwnPropSafe(reportRecord, 'gameplay');
  const rawPerformanceProp = readOwnPropSafe(reportRecord, 'performance');
  const rawEnvironmentProp = readOwnPropSafe(reportRecord, 'environment');
  const rawGameplay =
    rawGameplayProp.present && !rawGameplayProp.threw ? rawGameplayProp.value : undefined;
  const rawPerformance =
    rawPerformanceProp.present && !rawPerformanceProp.threw ? rawPerformanceProp.value : undefined;
  const rawEnvironment =
    rawEnvironmentProp.present && !rawEnvironmentProp.threw ? rawEnvironmentProp.value : undefined;
  const missingSections: string[] = [];
  if (!isSafePlainRecord(rawGameplay)) {
    missingSections.push('gameplay');
  }
  if (!isSafePlainRecord(rawPerformance)) {
    missingSections.push('performance');
  }
  if (!isSafePlainRecord(rawEnvironment)) {
    missingSections.push('environment');
  }
  if (missingSections.length > 0) {
    return {
      validation: {
        ok: false,
        errors: [
          `[${safeLabel}] Invalid report object (missing/malformed ${missingSections.join(', ')})`,
        ],
      },
      sanitizedReport: null,
    };
  }

  const gRecord = rawGameplay as Record<string, unknown>;
  const envRecord = rawEnvironment as Record<string, unknown>;
  const errors: string[] = [];
  const pushUniqueError = (msg: string): void => {
    if (!errors.includes(msg)) {
      errors.push(msg);
    }
  };

  // [R63-7 / R115-2 R3] Single-read own-property snapshots for all top-level, gameplay, and
  // environment scalars checked here, overridden as plain data properties in sanitizedReport so
  // one-shot throwing/switching getters can never re-execute or fail open in downstream validators.
  const ownMetaLoadStatusProp = readOwnPropSafe(gRecord, 'metaLoadStatus');
  const ownMetaLoadStatus =
    ownMetaLoadStatusProp.present && !ownMetaLoadStatusProp.threw
      ? ownMetaLoadStatusProp.value
      : undefined;
  if (ownMetaLoadStatus !== 'ok') {
    errors.push(
      `[${safeLabel}] Meta save load status mismatch: expected "ok", got "${safeScalarString(ownMetaLoadStatus)}"`,
    );
  }
  const ownModeProp = readOwnPropSafe(reportRecord, 'mode');
  const ownMode = ownModeProp.present && !ownModeProp.threw ? ownModeProp.value : undefined;
  if (ownModeProp.threw) {
    errors.push(`[${safeLabel}] Invalid mode: unreadable/throwing property`);
  }
  const ownTurretProp = readOwnPropSafe(gRecord, 'turretId');
  const rawTurret = ownTurretProp.present && !ownTurretProp.threw ? ownTurretProp.value : undefined;
  if (ownTurretProp.threw) {
    errors.push(`[${safeLabel}] Invalid gameplay.turretId: unreadable/throwing property`);
  }
  const ownSelectedProp = readOwnPropSafe(gRecord, 'selectedTurretConfirmed');
  const rawSelected =
    ownSelectedProp.present && !ownSelectedProp.threw ? ownSelectedProp.value : undefined;
  if (ownSelectedProp.threw) {
    errors.push(
      `[${safeLabel}] Invalid gameplay.selectedTurretConfirmed: unreadable/throwing property`,
    );
  }
  const ownTurretId =
    typeof rawTurret === 'string' && rawTurret.trim().length > 0 && rawTurret === rawTurret.trim()
      ? rawTurret
      : null;
  const ownSelectedTurret =
    typeof rawSelected === 'string' &&
    rawSelected.trim().length > 0 &&
    rawSelected === rawSelected.trim()
      ? rawSelected
      : null;
  if (
    ownMode === 'normal' &&
    (ownTurretId === null || ownSelectedTurret === null || ownSelectedTurret !== ownTurretId)
  ) {
    errors.push(
      `[${safeLabel}] Selected turret mismatch: requested "${safeScalarString(rawTurret)}", confirmed "${safeScalarString(rawSelected)}"`,
    );
  }

  // [R115-2 R2 / R3] Single-scan entity ID lists, consoleErrors, and scalar invariants BEFORE
  // delegated stats validators so hostile Proxy arrays (0 traps), length=1e9 sparse arrays
  // (O(1) fail-closed), and one-shot throwing/switching getters (reads === 1) never reach
  // raw accesses inside delegated validators or compareDeterminism.
  const ashlingListInsp = inspectEntityIdListSafe(
    readOwnPropSafe(gRecord, 'unrecognizedAshlingKinds'),
  );
  const cardListInsp = inspectEntityIdListSafe(
    readOwnPropSafe(gRecord, 'unrecognizedOfferedCardIds'),
  );
  const ownConsoleErrorsProp = readOwnPropSafe(reportRecord, 'consoleErrors');
  const ownConsoleErrors =
    ownConsoleErrorsProp.present && !ownConsoleErrorsProp.threw
      ? ownConsoleErrorsProp.value
      : undefined;
  const consoleErrorsInsp = ownConsoleErrorsProp.threw
    ? null
    : inspectCliDenseArraySafe(ownConsoleErrors, { allowNullProto: true });
  const consoleErrorsErrors: string[] = [];
  let consoleErrorsSnapshot: unknown[] = [];
  let consoleErrorsLen = 0;
  if (ownConsoleErrorsProp.threw) {
    consoleErrorsErrors.push(`[${safeLabel}] Invalid consoleErrors: unreadable/throwing property`);
  } else if (consoleErrorsInsp === null || !consoleErrorsInsp.ok) {
    if (consoleErrorsInsp === null || consoleErrorsInsp.reason === 'non-array') {
      const kind = ownConsoleErrors === null ? 'null' : typeof ownConsoleErrors;
      consoleErrorsErrors.push(
        `[${safeLabel}] Invalid consoleErrors: expected array (got ${kind})`,
      );
    } else if (consoleErrorsInsp.reason === 'proxy') {
      consoleErrorsErrors.push(`[${safeLabel}] Invalid consoleErrors: expected array (got proxy)`);
    } else if (consoleErrorsInsp.reason === 'non-plain-array') {
      consoleErrorsErrors.push(
        `[${safeLabel}] Invalid consoleErrors: expected plain array (got non-plain-array)`,
      );
    } else if (consoleErrorsInsp.reason === 'too-large') {
      consoleErrorsErrors.push(
        `[${safeLabel}] Invalid consoleErrors: array length ${consoleErrorsInsp.length} exceeds safety limit (${MAX_CLI_ARRAY_LENGTH})`,
      );
    } else {
      consoleErrorsErrors.push(
        `[${safeLabel}] Invalid consoleErrors: sparse hole (${consoleErrorsInsp.ownIndexCount}/${consoleErrorsInsp.length} elements present)`,
      );
    }
  } else {
    consoleErrorsLen = consoleErrorsInsp.length;
    consoleErrorsSnapshot = [];
    for (let i = 0; i < consoleErrorsInsp.length; i += 1) {
      const entryProp = readOwnIndexSafe(consoleErrorsInsp.arr, i, consoleErrorsInsp.length);
      if (entryProp.threw) {
        consoleErrorsErrors.push(
          `[${safeLabel}] Invalid consoleErrors[${i}]: unreadable/throwing element`,
        );
        consoleErrorsSnapshot.push(null);
        continue;
      }
      if (!entryProp.present) {
        consoleErrorsErrors.push(`[${safeLabel}] Invalid consoleErrors[${i}]: sparse hole`);
        consoleErrorsSnapshot.push(null);
        continue;
      }
      const entry: unknown = entryProp.value;
      if (!isSafePlainRecord(entry)) {
        const kind =
          entry === null
            ? 'null'
            : isLiveProxyObjectSafe(entry)
              ? 'proxy'
              : safeIsArray(entry)
                ? 'array'
                : typeof entry;
        consoleErrorsErrors.push(
          `[${safeLabel}] Invalid consoleErrors[${i}]: expected object (got ${kind})`,
        );
        consoleErrorsSnapshot.push(null);
        continue;
      }
      const entrySourceProp = readOwnPropSafe(entry, 'source');
      const entryTextProp = readOwnPropSafe(entry, 'text');
      const entrySource =
        entrySourceProp.present && !entrySourceProp.threw ? entrySourceProp.value : undefined;
      const entryText =
        entryTextProp.present && !entryTextProp.threw ? entryTextProp.value : undefined;
      if (typeof entrySource !== 'string' || typeof entryText !== 'string') {
        consoleErrorsErrors.push(
          `[${safeLabel}] Invalid consoleErrors[${i}]: expected string source and text fields`,
        );
        consoleErrorsSnapshot.push(null);
      } else {
        consoleErrorsSnapshot.push({ source: entrySource, text: entryText });
      }
    }
  }

  const ownCrossOriginIsolatedProp = readOwnPropSafe(envRecord, 'crossOriginIsolated');
  const ownCrossOriginIsolated =
    ownCrossOriginIsolatedProp.present && !ownCrossOriginIsolatedProp.threw
      ? ownCrossOriginIsolatedProp.value
      : undefined;
  const ownTimerResolutionMsProp = readOwnPropSafe(envRecord, 'timerResolutionMs');
  const ownTimerResolutionMs =
    ownTimerResolutionMsProp.present && !ownTimerResolutionMsProp.threw
      ? ownTimerResolutionMsProp.value
      : undefined;
  const ownRequestedSeedProp = readOwnPropSafe(gRecord, 'requestedSeed');
  const ownRequestedSeed =
    ownRequestedSeedProp.present && !ownRequestedSeedProp.threw
      ? ownRequestedSeedProp.value
      : undefined;
  const ownSeedProp = readOwnPropSafe(gRecord, 'seed');
  const ownSeed = ownSeedProp.present && !ownSeedProp.threw ? ownSeedProp.value : undefined;
  const ownRequestedStartTideProp = readOwnPropSafe(gRecord, 'requestedStartTide');
  const ownStartTideProp = readOwnPropSafe(gRecord, 'startTide');
  const hasOwnRequestedStartTide =
    ownRequestedStartTideProp.present && !ownRequestedStartTideProp.threw;
  const hasOwnStartTide = ownStartTideProp.present && !ownStartTideProp.threw;
  const ownRequestedStartTide = hasOwnRequestedStartTide
    ? ownRequestedStartTideProp.value
    : undefined;
  const ownStartTide = hasOwnStartTide ? ownStartTideProp.value : undefined;
  const ownConsoleErrorCountProp = readOwnPropSafe(gRecord, 'consoleErrorCount');
  const ownConsoleErrorCount =
    ownConsoleErrorCountProp.present && !ownConsoleErrorCountProp.threw
      ? ownConsoleErrorCountProp.value
      : undefined;

  const gameplayOverrides: Record<string, unknown> = {
    unrecognizedAshlingKinds: ashlingListInsp.ok ? ashlingListInsp.items : [],
    unrecognizedOfferedCardIds: cardListInsp.ok ? cardListInsp.items : [],
  };
  if (ownMetaLoadStatusProp.present) {
    gameplayOverrides['metaLoadStatus'] = ownMetaLoadStatus;
  }
  if (ownTurretProp.present) {
    gameplayOverrides['turretId'] = rawTurret;
  }
  if (ownSelectedProp.present) {
    gameplayOverrides['selectedTurretConfirmed'] = rawSelected;
  }
  if (ownRequestedSeedProp.present) {
    gameplayOverrides['requestedSeed'] = ownRequestedSeed;
  }
  if (ownSeedProp.present) {
    gameplayOverrides['seed'] = ownSeed;
  }
  if (ownRequestedStartTideProp.present) {
    gameplayOverrides['requestedStartTide'] = ownRequestedStartTide;
  }
  if (ownStartTideProp.present) {
    gameplayOverrides['startTide'] = ownStartTide;
  }
  if (ownConsoleErrorCountProp.present) {
    gameplayOverrides['consoleErrorCount'] = ownConsoleErrorCount;
  }
  const sanitizedGameplay = cloneOwnDescriptorsWithOverrides(gRecord, gameplayOverrides);

  const environmentOverrides: Record<string, unknown> = {};
  if (ownCrossOriginIsolatedProp.present) {
    environmentOverrides['crossOriginIsolated'] = ownCrossOriginIsolated;
  }
  if (ownTimerResolutionMsProp.present) {
    environmentOverrides['timerResolutionMs'] = ownTimerResolutionMs;
  }
  const sanitizedEnvironment = cloneOwnDescriptorsWithOverrides(envRecord, environmentOverrides);

  const reportOverrides: Record<string, unknown> = {
    gameplay: sanitizedGameplay,
    performance: rawPerformance,
    environment: sanitizedEnvironment,
    consoleErrors: consoleErrorsSnapshot,
  };
  if (ownModeProp.present) {
    reportOverrides['mode'] = ownModeProp.threw ? undefined : ownMode;
  }
  const sanitizedReport = cloneOwnDescriptorsWithOverrides(
    reportRecord,
    reportOverrides,
  ) as unknown as PlaytestRunReport;

  const collectSafeDelegatedIssues = (
    validatorName: string,
    run: () => readonly string[],
  ): void => {
    try {
      const delegated = run();
      for (let i = 0; i < delegated.length; i += 1) {
        pushUniqueError(`[${safeLabel}] ${delegated[i]!}`);
      }
    } catch {
      pushUniqueError(
        `[${safeLabel}] ${validatorName}: unreadable/corrupted report field (threw during validation)`,
      );
    }
  };
  // [R55-3 / R65-7] Enforce perfByTide sum parity & full screenshot evidence chain via shared core validator
  collectSafeDelegatedIssues('validateCoreSingleRunProvenance', () =>
    validateCoreSingleRunProvenance(sanitizedReport, safeLabel, {
      allowNormalTimeout: allowTimeout,
      verboseTimeoutMessage: true,
      allowDirty,
      enforcePerfByTideSum,
    }),
  );
  collectSafeDelegatedIssues('validateOutcomeHpBounds', () =>
    validateOutcomeHpBounds(sanitizedReport, safeLabel, {
      enforceDefeatZeroHp: true,
    }),
  );
  collectSafeDelegatedIssues('validateSimActiveCombatFrameWorkMs', () =>
    validateSimActiveCombatFrameWorkMs(sanitizedReport, safeLabel),
  );
  collectSafeDelegatedIssues('validateThrottleAndRedlineConsistency', () =>
    validateThrottleAndRedlineConsistency(sanitizedReport, safeLabel),
  );
  if (!ashlingListInsp.ok) {
    errors.push(
      `[${safeLabel}] Invalid gameplay.unrecognizedAshlingKinds: ${ashlingListInsp.reason}`,
    );
  } else if (ashlingListInsp.items.length > 0 && !allowUnrecognizedEntities) {
    const joined = safeJoinStringArray(ashlingListInsp.items, ', ') ?? ashlingListInsp.items.join(', ');
    errors.push(
      `[${safeLabel}] Unrecognized ashling kind(s): [${joined}] (update bot-policy catalog or pass allowUnrecognizedEntities: true)`,
    );
  }
  if (!cardListInsp.ok) {
    errors.push(
      `[${safeLabel}] Invalid gameplay.unrecognizedOfferedCardIds: ${cardListInsp.reason}`,
    );
  } else if (cardListInsp.items.length > 0 && !allowUnrecognizedEntities) {
    const joined = safeJoinStringArray(cardListInsp.items, ', ') ?? cardListInsp.items.join(', ');
    errors.push(
      `[${safeLabel}] Unrecognized offered card/tuning ID(s): [${joined}] (update bot-policy catalog or pass allowUnrecognizedEntities: true)`,
    );
  }
  if (!isValidTimerResolutionMs(ownCrossOriginIsolated, ownTimerResolutionMs)) {
    errors.push(
      `[${safeLabel}] Invalid environment.timerResolutionMs=${safeScalarString(ownTimerResolutionMs)} for crossOriginIsolated=${safeScalarString(ownCrossOriginIsolated)}`,
    );
  }
  if (
    !isUint32Seed(ownRequestedSeed) ||
    !isUint32Seed(ownSeed) ||
    ownSeed !== ownRequestedSeed
  ) {
    errors.push(
      `[${safeLabel}] Seed mismatch: requested ${safeScalarString(ownRequestedSeed)}, reported ${safeScalarString(ownSeed)} (must be uint32 integer in [0, 4294967295])`,
    );
  }
  if (
    !hasOwnRequestedStartTide ||
    !hasOwnStartTide ||
    (ownRequestedStartTide ?? null) !== (ownStartTide ?? null)
  ) {
    errors.push(
      `[${safeLabel}] Start tide mismatch: requested ${safeScalarString(ownRequestedStartTide)}, reported ${safeScalarString(ownStartTide)}`,
    );
  }
  for (let i = 0; i < consoleErrorsErrors.length; i += 1) {
    errors.push(consoleErrorsErrors[i]!);
  }
  if (
    typeof ownConsoleErrorCount !== 'number' ||
    !Number.isFinite(ownConsoleErrorCount) ||
    ownConsoleErrorCount !== 0 ||
    consoleErrorsLen > 0
  ) {
    const countLabel =
      typeof ownConsoleErrorCount === 'number' &&
      Number.isFinite(ownConsoleErrorCount) &&
      ownConsoleErrorCount >= 0
        ? String(Math.max(ownConsoleErrorCount, consoleErrorsLen))
        : safeScalarString(ownConsoleErrorCount);
    errors.push(`[${safeLabel}] Captured ${countLabel} runtime/console error(s)`);
  }

  return {
    validation: {
      ok: errors.length === 0,
      errors,
    },
    sanitizedReport,
  };
}

const MAX_CLI_ARRAY_LENGTH = 65_536;

type DenseCliArrayInspection =
  | {
      readonly ok: true;
      readonly arr: readonly unknown[];
      readonly length: number;
    }
  | {
      readonly ok: false;
      readonly reason: 'non-array' | 'proxy' | 'non-plain-array' | 'too-large' | 'sparse';
      readonly arr: readonly unknown[] | null;
      readonly length: number;
      readonly ownIndexCount: number;
    };

function inspectCliDenseArraySafe(
  value: unknown,
  options?: { readonly allowNullProto?: boolean; readonly maxLength?: number },
): DenseCliArrayInspection {
  if (!safeIsArray(value)) {
    return { ok: false, reason: 'non-array', arr: null, length: 0, ownIndexCount: 0 };
  }
  if (isNodeUtilExoticObjectSafe(value)) {
    return { ok: false, reason: 'proxy', arr: null, length: 0, ownIndexCount: 0 };
  }
  const allowNullProto = options?.allowNullProto === true;
  if (allowNullProto) {
    try {
      const proto: unknown = Object.getPrototypeOf(value);
      if (
        (proto !== Array.prototype && proto !== null) ||
        Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
      ) {
        return { ok: false, reason: 'non-plain-array', arr: null, length: 0, ownIndexCount: 0 };
      }
    } catch {
      return { ok: false, reason: 'non-plain-array', arr: null, length: 0, ownIndexCount: 0 };
    }
  } else if (!isPlainArraySafe(value)) {
    return { ok: false, reason: 'non-plain-array', arr: null, length: 0, ownIndexCount: 0 };
  }
  const len = safeArrayLength(value);
  if (len === null) {
    return { ok: false, reason: 'non-plain-array', arr: null, length: 0, ownIndexCount: 0 };
  }
  const maxLength = options?.maxLength ?? MAX_CLI_ARRAY_LENGTH;
  if (len > maxLength) {
    return { ok: false, reason: 'too-large', arr: null, length: len, ownIndexCount: 0 };
  }
  let ownNames: string[];
  try {
    ownNames = Object.getOwnPropertyNames(value);
  } catch {
    return { ok: false, reason: 'non-plain-array', arr: null, length: len, ownIndexCount: 0 };
  }
  let ownIndexCount = 0;
  for (let i = 0; i < ownNames.length; i += 1) {
    if (isCanonicalArrayIndexKey(ownNames[i]!, len)) {
      ownIndexCount += 1;
    }
  }
  if (ownIndexCount < len) {
    return { ok: false, reason: 'sparse', arr: value, length: len, ownIndexCount };
  }
  return { ok: true, arr: value, length: len };
}

type EntityIdListInspection =
  | { readonly ok: true; readonly reason: null; readonly items: readonly string[] }
  | { readonly ok: false; readonly reason: string; readonly items: null };

function inspectEntityIdListSafe(prop: SafeOwnPropRead): EntityIdListInspection {
  if (prop.threw) {
    return {
      ok: false,
      reason: 'expected array of non-empty strings (got <thrown>)',
      items: null,
    };
  }
  const value = prop.present ? prop.value : undefined;
  const arrInsp = inspectCliDenseArraySafe(value, { allowNullProto: true });
  if (!arrInsp.ok) {
    if (arrInsp.reason === 'non-array') {
      const kind = value === null ? 'null' : typeof value;
      return {
        ok: false,
        reason: `expected array of non-empty strings (got ${kind})`,
        items: null,
      };
    }
    if (arrInsp.reason === 'proxy') {
      return {
        ok: false,
        reason: 'expected array of non-empty strings (got proxy)',
        items: null,
      };
    }
    if (arrInsp.reason === 'non-plain-array') {
      return {
        ok: false,
        reason: 'expected array of non-empty strings (got non-plain-array)',
        items: null,
      };
    }
    if (arrInsp.reason === 'too-large') {
      return {
        ok: false,
        reason: `expected array of non-empty strings (array length ${arrInsp.length} exceeds safety limit ${MAX_CLI_ARRAY_LENGTH})`,
        items: null,
      };
    }
    return {
      ok: false,
      reason: `expected array of non-empty strings (sparse hole: ${arrInsp.ownIndexCount}/${arrInsp.length} elements present)`,
      items: null,
    };
  }
  const items: string[] = [];
  for (let i = 0; i < arrInsp.length; i += 1) {
    const entryProp = readOwnIndexSafe(arrInsp.arr, i, arrInsp.length);
    if (entryProp.threw) {
      return {
        ok: false,
        reason: `expected array of non-empty strings (invalid entry at index ${i}: <thrown>)`,
        items: null,
      };
    }
    if (!entryProp.present) {
      return {
        ok: false,
        reason: `expected array of non-empty strings (invalid entry at index ${i}: sparse hole)`,
        items: null,
      };
    }
    const entry: unknown = entryProp.value;
    if (typeof entry !== 'string' || entry.trim().length === 0 || entry !== entry.trim()) {
      const entryKind =
        entry === null
          ? 'null'
          : typeof entry === 'string'
            ? entry.trim().length === 0
              ? 'empty/whitespace string'
              : 'untrimmed string'
            : typeof entry;
      return {
        ok: false,
        reason: `expected array of non-empty strings (invalid entry at index ${i}: ${entryKind})`,
        items: null,
      };
    }
    items.push(entry);
  }
  return { ok: true, reason: null, items };
}

function buildSafeOverrideShell(
  overrides: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const shell: Record<string, unknown> = {};
  const overrideKeys = Object.keys(overrides);
  for (let i = 0; i < overrideKeys.length; i += 1) {
    const key = overrideKeys[i]!;
    Object.defineProperty(shell, key, {
      value: overrides[key],
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return shell;
}

function cloneOwnDescriptorsWithOverrides(
  source: Record<string, unknown>,
  overrides: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  if (isProxyObjectSafe(source) || isNodeUtilExoticObjectSafe(source)) {
    return buildSafeOverrideShell(overrides);
  }
  try {
    const proto: unknown = Object.getPrototypeOf(source);
    const safeProto = proto === null ? null : Object.prototype;
    const target = Object.create(safeProto) as Record<string, unknown>;
    const ownKeys = Reflect.ownKeys(source);
    for (let i = 0; i < ownKeys.length; i += 1) {
      const key = ownKeys[i]!;
      if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(overrides, key)) {
        continue;
      }
      const desc = Object.getOwnPropertyDescriptor(source, key);
      if (desc !== undefined) {
        Object.defineProperty(target, key, desc);
      }
    }
    const overrideKeys = Object.keys(overrides);
    for (let i = 0; i < overrideKeys.length; i += 1) {
      const key = overrideKeys[i]!;
      Object.defineProperty(target, key, {
        value: overrides[key],
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return target;
  } catch {
    return buildSafeOverrideShell(overrides);
  }
}

function isSafePlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || value === undefined || typeof value !== 'object') {
    return false;
  }
  if (isProxyObjectSafe(value) || isNodeUtilExoticObjectSafe(value)) {
    return false;
  }
  return isPlainRecord(value);
}

function safeIsArray(value: unknown): value is unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

function safeArrayLength(value: unknown): number | null {
  try {
    if (!Array.isArray(value)) {
      return null;
    }
    const len = value.length;
    return typeof len === 'number' && Number.isSafeInteger(len) && len >= 0 ? len : null;
  } catch {
    return null;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || value === undefined || typeof value !== 'object') {
    return false;
  }
  try {
    return !Array.isArray(value);
  } catch {
    return false;
  }
}

function isStrictPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) {
    return false;
  }
  try {
    const proto: unknown = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch {
    return false;
  }
}

function safeJoinStringArray(arr: unknown, separator: string): string | null {
  const insp = inspectCliDenseArraySafe(arr, { allowNullProto: true });
  if (!insp.ok) {
    return null;
  }
  const parts: string[] = [];
  for (let i = 0; i < insp.length; i += 1) {
    const itemProp = readOwnIndexSafe(insp.arr, i, insp.length);
    if (itemProp.threw || !itemProp.present) {
      return null;
    }
    parts.push(safeScalarString(itemProp.value));
  }
  return parts.join(separator);
}

function hasAnyDifficultyGateTide1To10Entry(timeline: readonly unknown[]): boolean {
  const insp = inspectCliDenseArraySafe(timeline, { allowNullProto: true });
  if (!insp.ok) {
    return true;
  }
  for (let i = 0; i < insp.length; i += 1) {
    const entryProp = readOwnIndexSafe(insp.arr, i, insp.length);
    if (entryProp.threw) {
      return true;
    }
    if (!entryProp.present) {
      continue;
    }
    const entry: unknown = entryProp.value;
    if (!isStrictPlainRecord(entry)) {
      continue;
    }
    const rawTide = readOwnRecordProp(entry, 'tide');
    if (
      typeof rawTide === 'number' &&
      Number.isSafeInteger(rawTide) &&
      rawTide >= 1 &&
      rawTide <= 10
    ) {
      return true;
    }
  }
  return false;
}

interface SnapshotDifficultyGateAlarmEntry {
  readonly ok: boolean;
  readonly alarm: Record<string, unknown> | null;
  readonly msg: unknown;
}

interface DifficultyGateMissingTimelineSnapshot {
  readonly reportMode: unknown;
  readonly gRec: Record<string, unknown>;
  readonly gate: Record<string, unknown>;
  readonly evaluated: unknown;
  readonly passed: unknown;
  readonly hasOwnHpLostT10: boolean;
  readonly hpLostT10: unknown;
  readonly startTideVal: unknown;
  readonly finalTideVal: unknown;
  readonly outcomeVal: unknown;
  readonly tideTimelineValid: boolean;
  readonly tideTimelineEntryThrew: boolean;
  readonly timelineTideSnapshot: readonly Record<string, unknown>[];
  readonly alarmEntries: readonly SnapshotDifficultyGateAlarmEntry[];
}

function isValidMissingTimelineDifficultyGateNull(
  snapshot: DifficultyGateMissingTimelineSnapshot,
): boolean {
  if (snapshot.reportMode !== 'normal') {
    return false;
  }
  if (snapshot.evaluated !== true) {
    return false;
  }
  if (!snapshot.hasOwnHpLostT10 || snapshot.hpLostT10 !== null) {
    return false;
  }
  const { gate, gRec } = snapshot;
  const hpLost9Prop = readOwnPropSafe(gate, 'hpLostThroughTide9');
  if (hpLost9Prop.threw || (hpLost9Prop.present && hpLost9Prop.value !== null)) {
    return false;
  }
  const hpByTideProp = readOwnPropSafe(gate, 'hpByTide');
  if (hpByTideProp.threw) {
    return false;
  }
  if (hpByTideProp.present) {
    const ownHpByTide = hpByTideProp.value;
    if (!isStrictPlainRecord(ownHpByTide)) {
      return false;
    }
    try {
      for (let t = 1; t <= 10; t += 1) {
        if (Object.prototype.hasOwnProperty.call(ownHpByTide, String(t))) {
          return false;
        }
      }
    } catch {
      return false;
    }
  }
  const ownPolicy = readOwnRecordProp(gRec, 'policy');
  if (ownPolicy !== 'dumb' && ownPolicy !== 'tactical') {
    return false;
  }
  const isJumpStart = (value: unknown): boolean =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 2 && value <= 20;
  if (
    isJumpStart(snapshot.startTideVal) ||
    isJumpStart(readOwnRecordProp(gRec, 'requestedStartTide'))
  ) {
    return false;
  }
  const ownWarmupFrames = readOwnRecordProp(gRec, 'warmupFrames');
  if (ownWarmupFrames !== 0) {
    return false;
  }
  const ownFinalTide = snapshot.finalTideVal;
  if (
    typeof ownFinalTide !== 'number' ||
    !Number.isSafeInteger(ownFinalTide) ||
    ownFinalTide < 1
  ) {
    return false;
  }
  const ownOutcome = snapshot.outcomeVal;
  if (ownOutcome !== 'victory' && ownOutcome !== 'defeat' && ownOutcome !== 'timeout') {
    return false;
  }
  if (
    !snapshot.tideTimelineValid ||
    snapshot.tideTimelineEntryThrew ||
    hasAnyDifficultyGateTide1To10Entry(snapshot.timelineTideSnapshot)
  ) {
    return false;
  }
  const expectedCodes: string[] = [];
  if (ownPolicy === 'dumb') {
    if (ownFinalTide >= 10) {
      const clearedTide10 =
        ownFinalTide > 10 || (ownFinalTide === 10 && ownOutcome === 'victory');
      expectedCodes.push(
        clearedTide10 ? 'dumb_no_damage_past_t10' : 'dumb_zero_damage_t1_t9',
      );
    }
    if (ownFinalTide >= 16 && ownOutcome !== 'victory') {
      expectedCodes.push('dumb_cleared_t15');
    }
    if (ownOutcome === 'victory') {
      expectedCodes.push('dumb_cleared_t20');
    }
  } else if (ownOutcome === 'defeat' && ownFinalTide < 8) {
    expectedCodes.push('tactical_died_before_t8');
  }
  const expectedPassed = expectedCodes.length === 0;
  if (snapshot.passed !== expectedPassed) {
    return false;
  }
  if (snapshot.alarmEntries.length !== expectedCodes.length) {
    return false;
  }
  for (let i = 0; i < expectedCodes.length; i += 1) {
    const alarmEntry = snapshot.alarmEntries[i]!;
    if (!alarmEntry.ok || alarmEntry.alarm === null || !isStrictPlainRecord(alarmEntry.alarm)) {
      return false;
    }
    const code = readOwnRecordProp(alarmEntry.alarm, 'code');
    const notify = readOwnRecordProp(alarmEntry.alarm, 'notify');
    const msg = alarmEntry.msg;
    if (
      code !== expectedCodes[i] ||
      notify !== '@tide-sys' ||
      typeof msg !== 'string' ||
      msg.trim().length === 0 ||
      msg !== msg.trim()
    ) {
      return false;
    }
  }
  return true;
}

function safeScalarString(value: unknown): string {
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
  return safeIsArray(value) ? '[array]' : `[${typeof value}]`;
}

export function printConsoleErrors(label: string, report: PlaytestRunReport): void {
  const safeLabel = safeScalarString(label);
  if (!isPlainRecord(report)) {
    return;
  }
  const reportRecord = report as unknown as Record<string, unknown>;
  const rawConsoleErrorsProp = readOwnPropSafe(reportRecord, 'consoleErrors');
  const rawConsoleErrors =
    rawConsoleErrorsProp.present && !rawConsoleErrorsProp.threw
      ? rawConsoleErrorsProp.value
      : undefined;
  const consoleErrInsp = rawConsoleErrorsProp.threw
    ? null
    : inspectCliDenseArraySafe(rawConsoleErrors, { allowNullProto: true });
  const errLen = consoleErrInsp !== null && consoleErrInsp.ok ? consoleErrInsp.length : 0;
  const rawGameplay = readOwnRecordProp(reportRecord, 'gameplay');
  const rawCount = isPlainRecord(rawGameplay)
    ? readOwnRecordProp(rawGameplay, 'consoleErrorCount')
    : undefined;
  const validCount = typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0;
  if (consoleErrInsp !== null && consoleErrInsp.ok && errLen === 0 && rawCount === 0) {
    return;
  }
  const countLabel = validCount ? String(Math.max(rawCount, errLen)) : safeScalarString(rawCount);
  if (consoleErrInsp === null || !consoleErrInsp.ok) {
    const kind = rawConsoleErrorsProp.threw
      ? '<thrown>'
      : consoleErrInsp === null || consoleErrInsp.reason === 'non-array'
        ? rawConsoleErrors === null
          ? 'null'
          : typeof rawConsoleErrors
        : consoleErrInsp.reason === 'too-large'
          ? `array-too-large:${consoleErrInsp.length}`
          : consoleErrInsp.reason === 'sparse'
            ? `sparse-array:${consoleErrInsp.ownIndexCount}/${consoleErrInsp.length}`
            : consoleErrInsp.reason;
    console.error(
      `[${safeLabel}] [Console Errors] ${countLabel} error(s) captured (invalid consoleErrors: ${kind})`,
    );
    return;
  }
  const errorsArr = consoleErrInsp.arr;
  console.error(`[${safeLabel}] [Console Errors] ${countLabel} error(s) captured:`);
  for (let i = 0; i < errLen; i += 1) {
    const errProp = readOwnIndexSafe(errorsArr, i, errLen);
    if (errProp.threw) {
      console.error(`  - [${safeLabel}] <invalid: unreadable/throwing element at index ${i}>`);
      continue;
    }
    if (!errProp.present) {
      console.error(`  - [${safeLabel}] <invalid: sparse hole at index ${i}>`);
      continue;
    }
    const err: unknown = errProp.value;
    if (!isPlainRecord(err)) {
      const kind = err === null ? 'null' : safeIsArray(err) ? 'array' : typeof err;
      console.error(`  - [${safeLabel}] <invalid: expected object at index ${i} (got ${kind})>`);
      continue;
    }
    console.error(
      `  - [${safeLabel}] [${safeScalarString(readOwnRecordProp(err, 'source'))}] ${safeScalarString(readOwnRecordProp(err, 'text'))}`,
    );
  }
}

function computeDisplayRatio(
  rawCount: unknown,
  combatFrames: unknown,
  storedRatio: unknown,
): number | null {
  if (
    typeof combatFrames === 'number' &&
    Number.isFinite(combatFrames) &&
    combatFrames > 0 &&
    typeof rawCount === 'number' &&
    Number.isFinite(rawCount) &&
    rawCount >= 0 &&
    rawCount <= combatFrames
  ) {
    return rawCount / combatFrames;
  }
  return typeof storedRatio === 'number' && Number.isFinite(storedRatio) ? storedRatio : null;
}

function formatDisplayRatioPct(ratio: number | null): string {
  return ratio === null ? 'n/a' : `${(ratio * 100).toFixed(1)}%`;
}

export function formatRunSummary(label: string, report: PlaytestRunReport): string {
  const safeLabel = safeScalarString(label);
  if (!isPlainRecord(report)) {
    const kind = report === null ? 'null' : safeIsArray(report) ? 'array' : typeof report;
    return `[${safeLabel}] <invalid report: ${kind}>`;
  }
  const reportRecord = report as unknown as Record<string, unknown>;
  const rawGameplay = readOwnRecordProp(reportRecord, 'gameplay');
  const gRec = isPlainRecord(rawGameplay) ? rawGameplay : null;
  const rawPerformance = readOwnRecordProp(reportRecord, 'performance');
  const pRecord = isPlainRecord(rawPerformance) ? rawPerformance : null;
  const rawEnvironment = readOwnRecordProp(reportRecord, 'environment');
  const envRecord = isPlainRecord(rawEnvironment) ? rawEnvironment : null;
  if (gRec === null) {
    const missing: string[] = ['gameplay'];
    if (pRecord === null) missing.push('performance');
    if (envRecord === null) missing.push('environment');
    return `[${safeLabel}] <invalid report: missing/malformed ${missing.join(', ')}>`;
  }
  const readOptField = (rec: Record<string, unknown> | null, key: string): unknown =>
    rec !== null ? readOwnRecordProp(rec, key) : undefined;

  let peaks: string;
  const peakConcurrentProp = readOwnPropSafe(gRec, 'peakConcurrentByTide');
  if (
    peakConcurrentProp.present &&
    !peakConcurrentProp.threw &&
    isPlainRecord(peakConcurrentProp.value)
  ) {
    try {
      peaks =
        Object.entries(peakConcurrentProp.value)
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .map(([tide, count]) => `T${tide}:${safeScalarString(count)}`)
          .join(', ') || 'none';
    } catch {
      peaks = '<invalid>';
    }
  } else {
    peaks = '<invalid>';
  }
  const screenshotPauseMs = readOptField(pRecord, 'screenshotPauseMs');
  const pauseNote =
    typeof screenshotPauseMs === 'number' &&
    Number.isFinite(screenshotPauseMs) &&
    screenshotPauseMs > 0
      ? ` (shotPause=${screenshotPauseMs}ms)`
      : '';
  const perfWarmupFrames = readOptField(pRecord, 'warmupFrames');
  const warmupNote =
    typeof perfWarmupFrames === 'number' &&
    Number.isFinite(perfWarmupFrames) &&
    perfWarmupFrames > 0
      ? ` warmup=${perfWarmupFrames}`
      : '';

  const reportMode = readOwnRecordProp(reportRecord, 'mode');
  const startTideVal = readOwnRecordProp(gRec, 'startTide');
  const finalTideVal = readOwnRecordProp(gRec, 'finalTide');
  const outcomeVal = readOwnRecordProp(gRec, 'outcome');

  let hpCurve: string;
  const tideTimelineProp = readOwnPropSafe(gRec, 'tideTimeline');
  const tideTimelineVal =
    tideTimelineProp.present && !tideTimelineProp.threw ? tideTimelineProp.value : undefined;
  const tideTimelineInsp = tideTimelineProp.threw
    ? null
    : inspectCliDenseArraySafe(tideTimelineVal, { allowNullProto: true });
  const tideTimelineValid = tideTimelineInsp !== null && tideTimelineInsp.ok;
  let tideTimelineEntryThrew = false;
  const timelineTideSnapshot: Record<string, unknown>[] = [];
  if (!tideTimelineValid) {
    hpCurve = '<invalid>';
  } else if (tideTimelineInsp.length === 0) {
    hpCurve = 'none';
  } else {
    const timelineParts: string[] = [];
    for (let i = 0; i < tideTimelineInsp.length; i += 1) {
      const entryProp = readOwnIndexSafe(tideTimelineInsp.arr, i, tideTimelineInsp.length);
      if (entryProp.threw) {
        tideTimelineEntryThrew = true;
        timelineParts.push('<invalid>');
        continue;
      }
      if (!entryProp.present || !isPlainRecord(entryProp.value)) {
        timelineParts.push('<invalid>');
        continue;
      }
      const entry = entryProp.value;
      const rawTide = readOwnRecordProp(entry, 'tide');
      if (isStrictPlainRecord(entry)) {
        timelineTideSnapshot.push({ tide: rawTide });
      }
      const hpEnd = readOwnRecordProp(entry, 'hpEnd');
      const hpEndLabel = hpEnd === null || hpEnd === undefined ? 'n/a' : safeScalarString(hpEnd);
      timelineParts.push(
        `T${safeScalarString(rawTide)}:${hpEndLabel}(-${safeScalarString(readOwnRecordProp(entry, 'hpLost'))})`,
      );
    }
    hpCurve = timelineParts.join(', ');
  }

  let diffGateLines: string[];
  const rawDiffGate = readOwnRecordProp(reportRecord, 'difficultyGate');
  const rawDiffAlarmsProp = isPlainRecord(rawDiffGate)
    ? readOwnPropSafe(rawDiffGate, 'alarms')
    : { present: false, value: undefined, threw: false };
  const rawDiffAlarms =
    rawDiffAlarmsProp.present && !rawDiffAlarmsProp.threw ? rawDiffAlarmsProp.value : undefined;
  const rawDiffAlarmsInsp = rawDiffAlarmsProp.threw
    ? null
    : inspectCliDenseArraySafe(rawDiffAlarms, { allowNullProto: true });
  const rawDiffAlarmsArr =
    rawDiffAlarmsInsp !== null &&
    (rawDiffAlarmsInsp.ok || (rawDiffAlarmsInsp.reason === 'sparse' && rawDiffAlarmsInsp.length <= 64))
      ? rawDiffAlarmsInsp.arr
      : null;
  if (!isPlainRecord(rawDiffGate) || rawDiffAlarmsInsp === null || rawDiffAlarmsArr === null) {
    diffGateLines = ['  difficultyGate: <invalid>'];
  } else {
    const rawDiffAlarmsLen = rawDiffAlarmsInsp.length;
    const alarmEntries: SnapshotDifficultyGateAlarmEntry[] = [];
    for (let i = 0; i < rawDiffAlarmsLen; i += 1) {
      const alarmProp = readOwnIndexSafe(rawDiffAlarmsArr, i, rawDiffAlarmsLen);
      if (alarmProp.threw || !alarmProp.present) {
        alarmEntries.push({ ok: false, alarm: null, msg: undefined });
        continue;
      }
      const alarmVal: unknown = alarmProp.value;
      if (!isPlainRecord(alarmVal)) {
        alarmEntries.push({ ok: false, alarm: null, msg: undefined });
        continue;
      }
      alarmEntries.push({
        ok: true,
        alarm: alarmVal,
        msg: readOwnRecordProp(alarmVal, 'message'),
      });
    }
    const evaluated = readOwnRecordProp(rawDiffGate, 'evaluated');
    const passed = readOwnRecordProp(rawDiffGate, 'passed');
    const hpLostT10Prop = readOwnPropSafe(rawDiffGate, 'hpLostThroughTide10');
    const hasOwnHpLostT10 = hpLostT10Prop.present && !hpLostT10Prop.threw;
    const hpLostT10 = hasOwnHpLostT10 ? hpLostT10Prop.value : undefined;
    const isValidHpLostNum =
      typeof hpLostT10 === 'number' && Number.isFinite(hpLostT10) && hpLostT10 >= 0;
    const hpLostLabel = hpLostT10Prop.threw
      ? '<invalid>'
      : !hasOwnHpLostT10 || hpLostT10 === null || hpLostT10 === undefined
        ? 'n/a'
        : safeScalarString(hpLostT10);
    const missingTimelineSnapshot: DifficultyGateMissingTimelineSnapshot = {
      reportMode,
      gRec,
      gate: rawDiffGate,
      evaluated,
      passed,
      hasOwnHpLostT10,
      hpLostT10,
      startTideVal,
      finalTideVal,
      outcomeVal,
      tideTimelineValid,
      tideTimelineEntryThrew,
      timelineTideSnapshot,
      alarmEntries,
    };
    if (rawDiffAlarmsLen > 0) {
      diffGateLines = [];
      const allowMissingTimelineNullHp =
        hpLostT10 === null && isValidMissingTimelineDifficultyGateNull(missingTimelineSnapshot);
      if (evaluated !== true || passed !== false) {
        diffGateLines.push(
          `  difficultyGate: <invalid> (inconsistent: alarms=${rawDiffAlarmsLen} with evaluated=${safeScalarString(evaluated)}, passed=${safeScalarString(passed)})`,
        );
      } else if (!(hasOwnHpLostT10 && (isValidHpLostNum || allowMissingTimelineNullHp))) {
        diffGateLines.push(
          `  difficultyGate: <invalid> (inconsistent: evaluated=true with invalid hpLostThroughTide10=${hpLostLabel})`,
        );
      }
      for (let i = 0; i < alarmEntries.length; i += 1) {
        const entry = alarmEntries[i]!;
        if (!entry.ok) {
          diffGateLines.push('  <invalid>');
          continue;
        }
        diffGateLines.push(
          typeof entry.msg === 'string' && entry.msg.trim().length > 0
            ? `  ${entry.msg}`
            : '  <invalid>',
        );
      }
    } else {
      let gateStatus: string;
      if (evaluated === true) {
        if (passed === true) {
          const allowMissingTimelineNullHp =
            hpLostT10 === null &&
            isValidMissingTimelineDifficultyGateNull(missingTimelineSnapshot);
          gateStatus =
            hasOwnHpLostT10 && (isValidHpLostNum || allowMissingTimelineNullHp)
              ? 'PASS'
              : '<invalid> (inconsistent: evaluated=true with invalid hpLostThroughTide10)';
        } else if (passed === false) {
          gateStatus = 'FAIL (inconsistent: passed=false with 0 alarms)';
        } else {
          gateStatus = '<invalid>';
        }
      } else if (evaluated === false) {
        if (passed === true) {
          gateStatus =
            hasOwnHpLostT10 && (hpLostT10 === null || isValidHpLostNum)
              ? 'N/A'
              : '<invalid> (invalid hpLostThroughTide10)';
        } else if (passed === false) {
          gateStatus = 'FAIL (inconsistent: evaluated=false, passed=false)';
        } else {
          gateStatus = '<invalid>';
        }
      } else {
        gateStatus = '<invalid>';
      }
      diffGateLines = [`  difficultyGate: ${gateStatus} (T1-T10 hpLost=${hpLostLabel})`];
    }
  }

  const startTideNote =
    (startTideVal ?? null) !== null ? ` startTide=T${safeScalarString(startTideVal)}` : '';
  const preAppliedInsp = inspectCliDenseArraySafe(readOwnRecordProp(gRec, 'preAppliedUpgrades'), {
    allowNullProto: true,
  });
  const preAppliedCount = preAppliedInsp.ok ? preAppliedInsp.length : 0;
  const preAppliedNote = preAppliedCount > 0 ? `(pre=${preAppliedCount})` : '';
  let seenKindsStr: string;
  const seenKindsProp = readOwnPropSafe(gRec, 'seenAshlingKinds');
  if (seenKindsProp.present && !seenKindsProp.threw && isPlainRecord(seenKindsProp.value)) {
    try {
      seenKindsStr =
        Object.entries(seenKindsProp.value)
          .map(([kind, count]) => `${kind}:${safeScalarString(count)}`)
          .join(', ') || 'none';
    } catch {
      seenKindsStr = '<invalid>';
    }
  } else {
    seenKindsStr = '<invalid>';
  }
  const coverageWarnings: string[] = [];
  const appendEntityCoverageWarning = (labelKey: string, prop: SafeOwnPropRead): void => {
    const listInsp = inspectEntityIdListSafe(prop);
    if (!listInsp.ok) {
      coverageWarnings.push(`${labelKey}=<invalid: ${listInsp.reason}>`);
    } else if (listInsp.items.length > 0) {
      const joined = safeJoinStringArray(listInsp.items, ', ') ?? listInsp.items.join(', ');
      coverageWarnings.push(`${labelKey}=[${joined}]`);
    }
  };
  appendEntityCoverageWarning(
    'unrecognizedAshlings',
    readOwnPropSafe(gRec, 'unrecognizedAshlingKinds'),
  );
  appendEntityCoverageWarning(
    'unrecognizedCards',
    readOwnPropSafe(gRec, 'unrecognizedOfferedCardIds'),
  );
  const coverageLine = `  coverage: seenKinds=${seenKindsStr}${coverageWarnings.length > 0 ? ` WARN(${coverageWarnings.join('; ')})` : ''}`;
  const gameHashStr = `${safeScalarString(readOptField(envRecord, 'gameTreeHash') ?? 'n/a')}${readOptField(envRecord, 'gameDirty') === true ? '(dirty)' : ''}`;
  const qaHashStr = `${safeScalarString(readOptField(envRecord, 'qaHarnessTreeHash') ?? 'n/a')}${readOptField(envRecord, 'qaHarnessDirty') === true ? '(dirty)' : ''}`;
  const stressTargetsNote =
    reportMode === 'stress'
      ? ` stressTargets=${safeScalarString(readOwnRecordProp(gRec, 'stressTargetCount') ?? 'n/a')}`
      : '';
  const combatFramesVal = readOwnRecordProp(gRec, 'combatFrames');
  const redlineRatio = computeDisplayRatio(
    readOwnRecordProp(gRec, 'redlineFrames'),
    combatFramesVal,
    readOwnRecordProp(gRec, 'redlineFrameRatio'),
  );
  const overheatedRatio = computeDisplayRatio(
    readOwnRecordProp(gRec, 'overheatedFrames'),
    combatFramesVal,
    readOwnRecordProp(gRec, 'overheatedFrameRatio'),
  );
  let tier0Ratio: number | null = null;
  const throttleTierProp = readOwnPropSafe(gRec, 'throttleTierFrames');
  const throttleTierVal =
    throttleTierProp.present && !throttleTierProp.threw ? throttleTierProp.value : undefined;
  const throttleTierInsp = throttleTierProp.threw
    ? null
    : inspectCliDenseArraySafe(throttleTierVal, { allowNullProto: true, maxLength: 4 });
  if (
    throttleTierInsp !== null &&
    throttleTierInsp.ok &&
    throttleTierInsp.length === 4 &&
    typeof combatFramesVal === 'number' &&
    Number.isInteger(combatFramesVal) &&
    combatFramesVal > 0
  ) {
    let tierSum = 0;
    let tier0Count = 0;
    let allValidTiers = true;
    for (let ti = 0; ti < 4; ti += 1) {
      const countProp = readOwnIndexSafe(throttleTierInsp.arr, ti, 4);
      if (countProp.threw || !countProp.present) {
        allValidTiers = false;
        break;
      }
      const count: unknown = countProp.value;
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
        allValidTiers = false;
        break;
      }
      if (ti === 0) {
        tier0Count = count;
      }
      tierSum += count;
    }
    if (allValidTiers && Number.isFinite(tierSum) && tierSum > 0) {
      tier0Ratio = tier0Count / tierSum;
    }
  }
  const hitstopFrozenRatio = computeDisplayRatio(
    readOptField(pRecord, 'hitstopFrozenFrames') ?? Number.NaN,
    combatFramesVal,
    readOptField(pRecord, 'hitstopFrozenFrameRatio') ?? Number.NaN,
  );

  let bossStr: string;
  const bossEncountersProp = readOwnPropSafe(gRec, 'bossEncounters');
  const bossEncountersVal =
    bossEncountersProp.present && !bossEncountersProp.threw ? bossEncountersProp.value : undefined;
  const bossInsp = bossEncountersProp.threw
    ? null
    : inspectCliDenseArraySafe(bossEncountersVal, { allowNullProto: true });
  if (bossInsp === null || !bossInsp.ok) {
    bossStr = '<invalid>';
  } else if (bossInsp.length === 0) {
    bossStr = 'no';
  } else {
    const bossParts: string[] = [];
    for (let i = 0; i < bossInsp.length; i += 1) {
      const bProp = readOwnIndexSafe(bossInsp.arr, i, bossInsp.length);
      if (bProp.threw || !bProp.present || !isPlainRecord(bProp.value)) {
        bossParts.push('<invalid>');
        continue;
      }
      const b = bProp.value;
      bossParts.push(
        `T${safeScalarString(readOwnRecordProp(b, 'tide'))}:${readOwnRecordProp(b, 'defeated') ? 'defeated' : 'alive'}`,
      );
    }
    bossStr = bossParts.join(',');
  }

  let screenshotsLine: string;
  const screenshotsProp = readOwnPropSafe(reportRecord, 'screenshots');
  const screenshotsVal =
    screenshotsProp.present && !screenshotsProp.threw ? screenshotsProp.value : undefined;
  const screenshotsInsp = screenshotsProp.threw
    ? null
    : inspectCliDenseArraySafe(screenshotsVal, { allowNullProto: true });
  if (screenshotsInsp === null || !screenshotsInsp.ok) {
    screenshotsLine = '  screenshots (<invalid>): <invalid>';
  } else if (screenshotsInsp.length === 0) {
    screenshotsLine = '  screenshots (0): none';
  } else {
    const shotParts: string[] = [];
    for (let i = 0; i < screenshotsInsp.length; i += 1) {
      const sProp = readOwnIndexSafe(screenshotsInsp.arr, i, screenshotsInsp.length);
      if (sProp.threw || !sProp.present || !isPlainRecord(sProp.value)) {
        shotParts.push('<invalid>');
        continue;
      }
      const s = sProp.value;
      shotParts.push(
        `${safeScalarString(readOwnRecordProp(s, 'key'))}=${safeScalarString(readOwnRecordProp(s, 'path'))}(${safeScalarString(readOwnRecordProp(s, 'bytes'))}B)`,
      );
    }
    screenshotsLine = `  screenshots (${screenshotsInsp.length}): ${shotParts.join(' | ')}`;
  }

  const wallDurationMs = readOptField(pRecord, 'wallDurationMs');
  const wallSecLabel =
    typeof wallDurationMs === 'number' && Number.isFinite(wallDurationMs)
      ? `${(wallDurationMs / 1000).toFixed(2)}s`
      : 'n/a';
  const rawViewport = readOptField(envRecord, 'viewport');
  const viewport = isPlainRecord(rawViewport) ? rawViewport : null;
  const vpWidth = viewport !== null ? readOwnRecordProp(viewport, 'width') : undefined;
  const vpHeight = viewport !== null ? readOwnRecordProp(viewport, 'height') : undefined;
  const vpDpr = viewport !== null ? readOwnRecordProp(viewport, 'dpr') : undefined;
  const vpMobileNote =
    viewport !== null && readOwnRecordProp(viewport, 'mobile') === true ? '(mobile)' : '';
  const rawRafDtMs = readOptField(pRecord, 'rafDtMs');
  const rafDtMs = isPlainRecord(rawRafDtMs) ? rawRafDtMs : null;
  const rafDtP50 = rafDtMs !== null ? readOwnRecordProp(rafDtMs, 'p50') : undefined;
  const rafDtP95 = rafDtMs !== null ? readOwnRecordProp(rafDtMs, 'p95') : undefined;
  const rafDtP99 = rafDtMs !== null ? readOwnRecordProp(rafDtMs, 'p99') : undefined;
  const rawCombatFrameWorkMs = readOptField(pRecord, 'combatFrameWorkMs');
  const combatFrameWorkMs = isPlainRecord(rawCombatFrameWorkMs) ? rawCombatFrameWorkMs : null;
  const combatWorkP50 =
    combatFrameWorkMs !== null ? readOwnRecordProp(combatFrameWorkMs, 'p50') : undefined;
  const combatWorkP95 =
    combatFrameWorkMs !== null ? readOwnRecordProp(combatFrameWorkMs, 'p95') : undefined;
  const combatWorkP99 =
    combatFrameWorkMs !== null ? readOwnRecordProp(combatFrameWorkMs, 'p99') : undefined;
  const rawSimActiveCombatFrameWorkMs = readOptField(pRecord, 'simActiveCombatFrameWorkMs');
  const simActiveCombatFrameWorkMs = isPlainRecord(rawSimActiveCombatFrameWorkMs)
    ? rawSimActiveCombatFrameWorkMs
    : null;
  const simActiveWorkP50 =
    simActiveCombatFrameWorkMs !== null
      ? readOwnRecordProp(simActiveCombatFrameWorkMs, 'p50')
      : undefined;
  const simActiveWorkP95 =
    simActiveCombatFrameWorkMs !== null
      ? readOwnRecordProp(simActiveCombatFrameWorkMs, 'p95')
      : undefined;
  const simActiveWorkP99 =
    simActiveCombatFrameWorkMs !== null
      ? readOwnRecordProp(simActiveCombatFrameWorkMs, 'p99')
      : undefined;
  const rawHeapSummary = readOptField(pRecord, 'heapSummary');
  const heapSummary = isPlainRecord(rawHeapSummary) ? rawHeapSummary : null;
  const heapSlope =
    heapSummary !== null ? readOwnRecordProp(heapSummary, 'slopeMbPer1kFrames') : undefined;
  const ownPhaserMode = readOptField(envRecord, 'phaserMode');
  const phaserModeStr = safeScalarString(ownPhaserMode ?? 'n/a');
  const ownReducedMotion = readOptField(envRecord, 'reducedMotion');
  const reducedMotionNote = ownReducedMotion === true ? ' WARN(reducedMotion=true)' : '';
  const ownSteadyStartMb = readOptField(pRecord, 'cdpPostGcSteadyStartMb');
  const steadyHeapNote =
    pRecord !== null && typeof ownSteadyStartMb === 'number' && Number.isFinite(ownSteadyStartMb)
      ? ` steadyDelta=${safeScalarString(readOwnRecordProp(pRecord, 'cdpSteadyRetainedDeltaMb') ?? 'n/a')}MB(lazy=${safeScalarString(readOwnRecordProp(pRecord, 'cdpLazyHydrationDeltaMb') ?? 'n/a')}MB@f${safeScalarString(readOwnRecordProp(pRecord, 'cdpPostGcSteadyStartFrame') ?? 'n/a')})`
      : '';

  return [
    `[${safeLabel}] outcome=${safeScalarString(outcomeVal)} turret=${safeScalarString(readOwnRecordProp(gRec, 'turretId'))} (sim=${safeScalarString(readOwnRecordProp(gRec, 'simTurretId'))}, confirmed=${safeScalarString(readOwnRecordProp(gRec, 'selectedTurretConfirmed') ?? 'n/a')}, load=${safeScalarString(readOwnRecordProp(gRec, 'metaLoadStatus') ?? 'n/a')}) policy=${safeScalarString(readOptField(envRecord, 'policyVersion'))} seed=${safeScalarString(readOwnRecordProp(gRec, 'seed'))}/${safeScalarString(readOwnRecordProp(gRec, 'requestedSeed'))}${startTideNote} hp=${safeScalarString(readOwnRecordProp(gRec, 'finalHp') ?? 'n/a')}/${safeScalarString(readOwnRecordProp(gRec, 'maxHp') ?? 'n/a')} ash=+${safeScalarString(readOwnRecordProp(gRec, 'lastRunAshEarned') ?? 'n/a')} vp=${safeScalarString(vpWidth)}x${safeScalarString(vpHeight)}@${safeScalarString(vpDpr)}x${vpMobileNote} pace=${safeScalarString(readOptField(envRecord, 'pace'))} tpf=${safeScalarString(readOwnRecordProp(reportRecord, 'ticksPerFrame'))} noHitstop=${safeScalarString(readOwnRecordProp(reportRecord, 'noHitstop'))} game=${gameHashStr} qa=${qaHashStr} phaser=${phaserModeStr}${stressTargetsNote}${reducedMotionNote}`,
    `  gameplay: tide=${safeScalarString(finalTideVal)} tick=${safeScalarString(readOwnRecordProp(gRec, 'finalTick'))} frames=${safeScalarString(readOwnRecordProp(gRec, 'renderedFrames'))}(measured=${safeScalarString(readOwnRecordProp(gRec, 'measuredFrames'))}${warmupNote}) kills=${safeScalarString(readOwnRecordProp(gRec, 'kills'))} redline=${formatDisplayRatioPct(redlineRatio)} overheated=${formatDisplayRatioPct(overheatedRatio)} t0=${formatDisplayRatioPct(tier0Ratio)} overheats=${safeScalarString(readOwnRecordProp(gRec, 'overheatCount'))} throttleDown=${safeScalarString(readOwnRecordProp(gRec, 'throttleDownCount'))} throttleUp=${safeScalarString(readOwnRecordProp(gRec, 'throttleUpCount'))}(obs=${safeScalarString(readOwnRecordProp(gRec, 'observedThrottleChanges'))}) upgrades=${safeScalarString(readOwnRecordProp(gRec, 'upgradesPickedCount'))}${preAppliedNote} boss=${bossStr} damageOverlapsPeak=${safeScalarString(readOwnRecordProp(gRec, 'damageOverlapsPeak'))} consoleErrors=${safeScalarString(readOwnRecordProp(gRec, 'consoleErrorCount'))}`,
    `  hpByTide: ${hpCurve}`,
    ...diffGateLines,
    `  peaksByTide: ${peaks}`,
    coverageLine,
    `  perf: wall=${wallSecLabel}${pauseNote} combatFps=${safeScalarString(readOptField(pRecord, 'combatEffectiveFps'))} allFps=${safeScalarString(readOptField(pRecord, 'effectiveFps'))} rafDt(p50/p95/p99)=${safeScalarString(rafDtP50)}/${safeScalarString(rafDtP95)}/${safeScalarString(rafDtP99)}ms combatWork(p50/p95/p99)=${safeScalarString(combatWorkP50)}/${safeScalarString(combatWorkP95)}/${safeScalarString(combatWorkP99)}ms simActive=${safeScalarString(simActiveWorkP50)}/${safeScalarString(simActiveWorkP95)}/${safeScalarString(simActiveWorkP99)}ms frz=${formatDisplayRatioPct(hitstopFrozenRatio)} longTasks(boot=${safeScalarString(readOptField(pRecord, 'bootLongTaskCount'))}/combat=${safeScalarString(readOptField(pRecord, 'combatLongTaskCount'))}, combatMax=${safeScalarString(readOptField(pRecord, 'combatMaxLongTaskMs'))}ms) heapSlope=${safeScalarString(heapSlope ?? 'n/a')}MB/1kf gcDelta=${safeScalarString(readOptField(pRecord, 'cdpRetainedDeltaMb') ?? 'n/a')}MB${steadyHeapNote} cdpHeap=${safeScalarString(readOptField(pRecord, 'cdpJsHeapUsedMb') ?? 'n/a')}MB coi=${safeScalarString(readOptField(envRecord, 'crossOriginIsolated'))} timerRes=${safeScalarString(readOptField(envRecord, 'timerResolutionMs'))}ms renderer=${safeScalarString(readOptField(envRecord, 'rendererType'))}`,
    screenshotsLine,
  ].join('\n');
}

export function formatPolicyPairSummary(
  tacticalReport: PlaytestRunReport,
  pairEval: PolicyPairGateEvaluation,
): string {
  const reportRec = isPlainSubRecord(tacticalReport) ? tacticalReport : null;
  const gameplayProp = readOwnPropSafe(reportRec, 'gameplay');
  const gRec =
    !gameplayProp.threw && gameplayProp.present && isPlainSubRecord(gameplayProp.value)
      ? gameplayProp.value
      : null;
  const redlineRatio =
    gRec !== null
      ? computeDisplayRatio(
          readOwnRecordProp(gRec, 'redlineFrames'),
          readOwnRecordProp(gRec, 'combatFrames'),
          readOwnRecordProp(gRec, 'redlineFrameRatio'),
        )
      : null;
  const evalRec = isPlainSubRecord(pairEval) ? pairEval : null;
  const passedProp = readOwnPropSafe(evalRec, 'passed');
  const passedLabel = passedProp.threw
    ? '<invalid>'
    : safeScalarString(passedProp.present ? passedProp.value : undefined);
  const tier0Prop = readOwnPropSafe(evalRec, 'tacticalTier0Ratio');
  const rawTier0 = tier0Prop.present && !tier0Prop.threw ? tier0Prop.value : undefined;
  const tier0Ratio =
    typeof rawTier0 === 'number' && Number.isFinite(rawTier0) ? rawTier0 : null;
  const alarmsProp = readOwnPropSafe(evalRec, 'alarms');
  let alarmCount = 'n/a';
  if (alarmsProp.present && !alarmsProp.threw) {
    const rawAlarms = alarmsProp.value;
    const alarmInsp = inspectCliDenseArraySafe(rawAlarms, { allowNullProto: false });
    if (alarmInsp.ok) {
      let validAlarms = true;
      for (let i = 0; i < alarmInsp.length; i += 1) {
        const entryProp = readOwnIndexSafe(alarmInsp.arr, i, alarmInsp.length);
        if (entryProp.threw || !entryProp.present || !isPlainSubRecord(entryProp.value)) {
          validAlarms = false;
          break;
        }
      }
      alarmCount = validAlarms ? String(alarmInsp.length) : '<invalid>';
    } else if (alarmInsp.reason === 'sparse' || alarmInsp.reason === 'too-large') {
      alarmCount = '<invalid>';
    }
  }
  const turretVal = gRec !== null ? readOwnRecordProp(gRec, 'turretId') : undefined;
  return `[PolicyPairGate] turret=${safeScalarString(turretVal ?? 'n/a')} passed=${passedLabel} tacticalTier0Ratio=${formatDisplayRatioPct(tier0Ratio)} redline=${formatDisplayRatioPct(redlineRatio)} alarms=${alarmCount}`;
}

function isNodeUtilExoticObjectSafe(value: object): boolean {
  try {
    return isNodeUtilExoticObject(value);
  } catch {
    return true;
  }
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

function pickMedianFromSortedFloat64(sorted: Float64Array): number {
  if (sorted.length === 0) {
    return 0;
  }
  const rank = 0.5 * (sorted.length - 1);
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
  const medianRaw = pickMedianFromSortedFloat64(sorted);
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
      sampleCount >= 2 &&
      (hasNonPositive || !Number.isFinite(rawSpreadRatio) || rawSpreadRatio > safeThreshold),
  };
}

export function formatMultiRunSpreadSummary(
  reports: readonly Pick<PlaytestRunReport, 'performance'>[],
  warnThresholdRatio = 0.15,
): string {
  const validThreshold = isValidPositiveThresholdRatio(warnThresholdRatio);
  const thresholdNote = validThreshold ? '' : ' warnThresholdRatio=<invalid>';
  const reportsIsArray = safeIsArray(reports);
  if (!reportsIsArray) {
    const kind = reports === null ? 'null' : typeof reports;
    return `[MultiRunSpread] <invalid reports: ${kind}>${thresholdNote}`;
  }
  if (isNodeUtilExoticObjectSafe(reports)) {
    return `[MultiRunSpread] <invalid reports: proxy>${thresholdNote}`;
  }
  if (!isPlainArraySafe(reports)) {
    return `[MultiRunSpread] <invalid reports: non-plain-array>${thresholdNote}`;
  }
  const reportsLen = safeArrayLength(reports);
  if (reportsLen === null) {
    return `[MultiRunSpread] <invalid reports: non-plain-array>${thresholdNote}`;
  }

  let ownKeys: string[];
  try {
    ownKeys = Object.getOwnPropertyNames(reports);
  } catch {
    return `[MultiRunSpread] <invalid reports: non-plain-array>${thresholdNote}`;
  }

  const initialCap = ownKeys.length > 1024 ? 1024 : ownKeys.length > 8 ? ownKeys.length : 8;
  let sampleBuf = new Float64Array(initialCap);
  let sampleCount = 0;
  let ownIndexCount = 0;
  let invalidReportCount = 0;
  const reportsRecord = reports as unknown as Record<string, unknown>;

  for (let k = 0; k < ownKeys.length; k += 1) {
    if (!Object.prototype.hasOwnProperty.call(ownKeys, k)) {
      continue;
    }
    const key = ownKeys[k];
    if (typeof key !== 'string' || !isCanonicalArrayIndexKey(key, reportsLen)) {
      continue;
    }
    ownIndexCount += 1;
    const reportProp = readOwnPropSafe(reportsRecord, key);
    if (!reportProp.present || reportProp.threw || !isPlainSubRecord(reportProp.value)) {
      invalidReportCount += 1;
      continue;
    }
    const perfProp = readOwnPropSafe(reportProp.value, 'performance');
    if (!perfProp.present || perfProp.threw || !isPlainSubRecord(perfProp.value)) {
      invalidReportCount += 1;
      continue;
    }
    const cfwProp = readOwnPropSafe(perfProp.value, 'combatFrameWorkMs');
    if (!cfwProp.present || cfwProp.threw || !isPlainSubRecord(cfwProp.value)) {
      invalidReportCount += 1;
      continue;
    }
    const p50Prop = readOwnPropSafe(cfwProp.value, 'p50');
    if (
      !p50Prop.present ||
      p50Prop.threw ||
      typeof p50Prop.value !== 'number' ||
      !Number.isFinite(p50Prop.value) ||
      p50Prop.value < 0
    ) {
      invalidReportCount += 1;
      continue;
    }
    if (sampleCount === sampleBuf.length) {
      const nextBuf = new Float64Array(sampleBuf.length * 2);
      nextBuf.set(sampleBuf);
      sampleBuf = nextBuf;
    }
    sampleBuf[sampleCount] = p50Prop.value;
    sampleCount += 1;
  }

  if (reportsLen > ownIndexCount) {
    invalidReportCount += reportsLen - ownIndexCount;
  }

  if (reportsLen > 0 && sampleCount === 0) {
    return `[MultiRunSpread] count=0 metric=combatFrameWorkMs.p50 min=<invalid> median=<invalid> max=<invalid> spreadRatio=<invalid> highVarianceWarning=<invalid> invalidReports=${invalidReportCount}${thresholdNote}`;
  }

  const effectiveThreshold = validThreshold ? warnThresholdRatio : 0.15;
  const spread = evaluateFloat64MultiRunSpread(sampleBuf, sampleCount, effectiveThreshold);
  const spreadPct =
    Number.isFinite(spread.spreadRatio) && Number.isFinite(spread.spreadRatio * 100)
      ? `${(spread.spreadRatio * 100).toFixed(1)}%`
      : 'Infinity';
  const hasInvalid = invalidReportCount > 0 || !validThreshold;
  const highVarLabel = hasInvalid ? '<invalid>' : String(spread.highVarianceWarning);
  const invalidNote = invalidReportCount > 0 ? ` invalidReports=${invalidReportCount}` : '';
  return `[MultiRunSpread] count=${spread.count} metric=combatFrameWorkMs.p50 min=${spread.min}ms median=${spread.median}ms max=${spread.max}ms spreadRatio=${spreadPct} highVarianceWarning=${highVarLabel}${invalidNote}${thresholdNote}`;
}

function formatSpreadRatioPct(raw: unknown): string {
  if (typeof raw !== 'number') {
    return 'n/a';
  }
  if (Number.isFinite(raw)) {
    return `${(raw * 100).toFixed(1)}%`;
  }
  return Number.isNaN(raw) ? 'n/a' : String(raw);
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

function readOwnRecordProp(obj: Record<string, unknown>, key: string): unknown {
  const prop = readOwnPropSafe(obj, key);
  return prop.present && !prop.threw ? prop.value : undefined;
}

function readOwnIndexSafe(
  arr: unknown,
  index: number,
  knownLength?: number,
): SafeOwnPropRead {
  if (!Number.isSafeInteger(index) || index < 0) {
    return { present: false, value: undefined, threw: false };
  }
  try {
    if (!Array.isArray(arr)) {
      return { present: false, value: undefined, threw: false };
    }
    if (knownLength !== undefined) {
      if (!Number.isSafeInteger(knownLength) || knownLength < 0) {
        return { present: true, value: undefined, threw: true };
      }
      if (index >= knownLength) {
        return { present: false, value: undefined, threw: false };
      }
    } else {
      const len = arr.length;
      if (typeof len !== 'number' || !Number.isSafeInteger(len) || len < 0) {
        return { present: true, value: undefined, threw: true };
      }
      if (index >= len) {
        return { present: false, value: undefined, threw: false };
      }
    }
    if (!Object.prototype.hasOwnProperty.call(arr, index)) {
      return { present: false, value: undefined, threw: false };
    }
    return { present: true, value: arr[index], threw: false };
  } catch {
    return { present: true, value: undefined, threw: true };
  }
}

type ExoticObjectPredicate = (value: unknown) => boolean;

const REFLECT_APPLY = Reflect.apply;
const FINALIZATION_UNREGISTER_DUMMY_TOKEN: Readonly<Record<string, never>> = Object.freeze({});
const EMPTY_PROBE_ARGS: readonly unknown[] = Object.freeze([]);
const HEADER_PROBE_ARGS: readonly unknown[] = Object.freeze(['x']);
const ZERO_ARG_PROBE_ARGS: readonly unknown[] = Object.freeze([0]);
const UNREGISTER_PROBE_ARGS: readonly unknown[] = Object.freeze([
  FINALIZATION_UNREGISTER_DUMMY_TOKEN,
]);

interface NodeUtilExoticInfo {
  readonly predicates: readonly ExoticObjectPredicate[];
  readonly isProxy: ExoticObjectPredicate | null;
  readonly byName: Readonly<Record<string, ExoticObjectPredicate | undefined>>;
}

function loadNodeUtilExoticInfo(): NodeUtilExoticInfo {
  const emptyInfo: NodeUtilExoticInfo = { predicates: [], isProxy: null, byName: {} };
  try {
    const loader: unknown =
      typeof process === 'object' && process !== null
        ? Reflect.get(process, 'getBuiltinModule')
        : undefined;
    if (typeof loader !== 'function') {
      return emptyInfo;
    }
    const utilMod: unknown = (loader as (id: string) => unknown).call(process, 'node:util');
    if (typeof utilMod !== 'object' || utilMod === null) {
      return emptyInfo;
    }
    const typesObj: unknown = Reflect.get(utilMod, 'types');
    if (typeof typesObj !== 'object' || typesObj === null) {
      return emptyInfo;
    }
    // Place isProxy FIRST so Proxies are caught in V8 C++ before any JS brand probe can run.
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
    const byName: Record<string, ExoticObjectPredicate | undefined> = {};
    let isProxy: ExoticObjectPredicate | null = null;
    for (let i = 0; i < predicateNames.length; i += 1) {
      const name = predicateNames[i]!;
      const fn: unknown = Reflect.get(typesObj, name);
      if (typeof fn === 'function') {
        const pred = fn as ExoticObjectPredicate;
        predicates.push(pred);
        byName[name] = pred;
        if (name === 'isProxy') {
          isProxy = pred;
        }
      }
    }
    const extraByNameOnly: readonly string[] = ['isStringObject'];
    for (let i = 0; i < extraByNameOnly.length; i += 1) {
      const name = extraByNameOnly[i]!;
      const fn: unknown = Reflect.get(typesObj, name);
      if (typeof fn === 'function') {
        byName[name] = fn as ExoticObjectPredicate;
      }
    }
    return { predicates, isProxy, byName };
  } catch {
    return emptyInfo;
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

function makeWebStreamBrandProbe(root: object): ExoticObjectPredicate | null {
  try {
    const ctor = readGlobalConstructor(root, ['ReadableStream']);
    if (typeof ctor !== 'function') {
      return null;
    }
    const sample: unknown = Reflect.construct(ctor as new () => object, []);
    if (typeof sample !== 'object' || sample === null) {
      return null;
    }
    const kTypeSym = Object.getOwnPropertySymbols(sample).find(
      (sym) => sym.description === 'kType',
    );
    if (kTypeSym === undefined) {
      return null;
    }
    return (value: unknown): boolean =>
      typeof value === 'object' &&
      value !== null &&
      Object.prototype.hasOwnProperty.call(value, kTypeSym);
  } catch {
    return null;
  }
}

function makeMessageChannelBrandProbe(root: object): ExoticObjectPredicate | null {
  // Only probe when MessageChannel.prototype exposes a native WebIDL getter for `port1`.
  // In Node.js (e.g. v26), MessageChannel has no C++ internal brand slot or prototype getter;
  // do NOT duck-type `{ port1, port2 }` data properties, which would falsely reject plain DTOs
  // carrying real MessagePort references. Non-reparented `new MessageChannel()` instances are
  // still caught in Phase 1 (`proto !== Object.prototype`), and reparented `port1`/`port2`
  // instances are still caught by the `MessagePort` brand probe.
  return makeGetterBrandProbe(root, ['MessageChannel'], 'port1');
}

function makeIntlSegmentsBrandProbe(root: object): ExoticObjectPredicate | null {
  try {
    const segCtor = readGlobalConstructor(root, ['Intl', 'Segmenter']);
    if (typeof segCtor !== 'function') {
      return null;
    }
    const segmenter: unknown = Reflect.construct(segCtor as new () => object, []);
    if (typeof segmenter !== 'object' || segmenter === null) {
      return null;
    }
    const segFn: unknown = Reflect.get(segmenter, 'segment');
    if (typeof segFn !== 'function') {
      return null;
    }
    const sample: unknown = REFLECT_APPLY(segFn as (input: string) => unknown, segmenter, ['a']);
    if (typeof sample !== 'object' || sample === null) {
      return null;
    }
    const proto: unknown = Object.getPrototypeOf(sample);
    if (typeof proto !== 'object' || proto === null) {
      return null;
    }
    const desc = Object.getOwnPropertyDescriptor(proto, 'containing');
    return makeBrandProbe(desc?.value, ZERO_ARG_PROBE_ARGS);
  } catch {
    return null;
  }
}

function makeStaticMethodArgBrandProbe(
  root: object,
  ctorPath: readonly string[],
  methodName: string,
): ExoticObjectPredicate | null {
  try {
    const ctor = readGlobalConstructor(root, ctorPath);
    if (ctor === null) {
      return null;
    }
    const fn: unknown = Reflect.get(ctor, methodName);
    if (typeof fn !== 'function') {
      return null;
    }
    const probeFn = fn as (arg: unknown) => unknown;
    return (value: unknown): boolean => {
      try {
        REFLECT_APPLY(probeFn, ctor, [value]);
        return true;
      } catch {
        return false;
      }
    };
  } catch {
    return null;
  }
}

interface NodeV8SerializerInstance {
  writeHeader(): void;
  writeValue(value: unknown): boolean;
  releaseBuffer(): Uint8Array;
}

type NodeV8SerializerCtor = new () => NodeV8SerializerInstance;

function loadNodeV8DefaultSerializer(): NodeV8SerializerCtor | null {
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
    const ctor: unknown = Reflect.get(v8Mod, 'DefaultSerializer');
    return typeof ctor === 'function' ? (ctor as NodeV8SerializerCtor) : null;
  } catch {
    return null;
  }
}

const MAX_V8_HEADER_PROBE_NODES = 64;
const MAX_V8_HEADER_PROBE_PROPS = 64;
const MAX_V8_HEADER_PROBE_STRING_LEN = 4096;
const MAX_V8_HEADER_PROBE_BYTE_LEN = 4096;

function makeSafeForV8HeaderProbePredicate(
  utilByName: Readonly<Record<string, ExoticObjectPredicate | undefined>>,
): (root: object) => boolean {
  const isNativeError = utilByName['isNativeError'];
  const isCryptoKey = utilByName['isCryptoKey'];
  const isKeyObject = utilByName['isKeyObject'];
  const isDate = utilByName['isDate'];
  const isRegExp = utilByName['isRegExp'];
  const isBoxedPrimitive = utilByName['isBoxedPrimitive'];
  const isStringObject = utilByName['isStringObject'];
  const isArrayBuffer = utilByName['isArrayBuffer'];
  const isSharedArrayBuffer = utilByName['isSharedArrayBuffer'];
  const isArrayBufferView = utilByName['isArrayBufferView'];
  const isMap = utilByName['isMap'];
  const isSet = utilByName['isSet'];
  const stringValueOfFn = Object.getOwnPropertyDescriptor(String.prototype, 'valueOf')?.value as
    | (() => string)
    | undefined;
  const regExpSourceGet = Object.getOwnPropertyDescriptor(RegExp.prototype, 'source')?.get;
  const isImmediateThrowLeaf = (obj: object): boolean =>
    utilByName['isPromise']?.(obj) === true ||
    utilByName['isWeakMap']?.(obj) === true ||
    utilByName['isWeakSet']?.(obj) === true ||
    utilByName['isGeneratorObject']?.(obj) === true ||
    utilByName['isMapIterator']?.(obj) === true ||
    utilByName['isSetIterator']?.(obj) === true ||
    utilByName['isModuleNamespaceObject']?.(obj) === true ||
    utilByName['isExternal']?.(obj) === true;

  const abByteLenGet = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')?.get;
  const sabProto = readPrototypeObject(readGlobalConstructor(globalThis, ['SharedArrayBuffer']));
  const sabByteLenGet =
    sabProto !== null ? Object.getOwnPropertyDescriptor(sabProto, 'byteLength')?.get : undefined;
  const dvByteLenGet = Object.getOwnPropertyDescriptor(DataView.prototype, 'byteLength')?.get;
  const typedArrayProto = Object.getPrototypeOf(Uint8Array.prototype) as object | null;
  const taByteLenGet =
    typedArrayProto !== null
      ? Object.getOwnPropertyDescriptor(typedArrayProto, 'byteLength')?.get
      : undefined;
  const mapSizeGet = Object.getOwnPropertyDescriptor(Map.prototype, 'size')?.get;
  const mapEntriesFn = Object.getOwnPropertyDescriptor(Map.prototype, 'entries')?.value as
    | (() => IterableIterator<[unknown, unknown]>)
    | undefined;
  const setSizeGet = Object.getOwnPropertyDescriptor(Set.prototype, 'size')?.get;
  const setValuesFn = Object.getOwnPropertyDescriptor(Set.prototype, 'values')?.value as
    | (() => IterableIterator<unknown>)
    | undefined;

  const readSmallByteLengthSafe = (obj: object): boolean => {
    const getters = [abByteLenGet, sabByteLenGet, dvByteLenGet, taByteLenGet];
    for (let i = 0; i < getters.length; i += 1) {
      const getter = getters[i];
      if (typeof getter !== 'function') {
        continue;
      }
      try {
        const len: unknown = REFLECT_APPLY(getter, obj, EMPTY_PROBE_ARGS);
        if (typeof len === 'number' && Number.isFinite(len) && len >= 0) {
          return len <= MAX_V8_HEADER_PROBE_BYTE_LEN;
        }
      } catch {
        // Receiver did not match this buffer/view getter; try next
      }
    }
    return false;
  };

  return (root: object): boolean => {
    try {
      const visited = new Set<object>();
      const stack: object[] = [root];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        if (visited.has(curr)) {
          continue;
        }
        if (visited.size >= MAX_V8_HEADER_PROBE_NODES) {
          return false;
        }
        visited.add(curr);
        if (isProxyObjectSafe(curr)) {
          if (curr === root) {
            return false;
          }
          // V8 ValueSerializer immediately throws DataCloneError on nested Proxies with 0 traps.
          continue;
        }
        if (curr !== root) {
          if (
            isNativeError?.(curr) === true ||
            isCryptoKey?.(curr) === true ||
            isKeyObject?.(curr) === true
          ) {
            return false;
          }
          if (isImmediateThrowLeaf(curr) || isDate?.(curr) === true) {
            continue;
          }
          if (isRegExp?.(curr) === true) {
            if (typeof regExpSourceGet !== 'function') {
              return false;
            }
            const src: unknown = REFLECT_APPLY(regExpSourceGet, curr, EMPTY_PROBE_ARGS);
            if (typeof src !== 'string' || src.length > MAX_V8_HEADER_PROBE_STRING_LEN) {
              return false;
            }
            continue;
          }
          if (isBoxedPrimitive?.(curr) === true) {
            if (isStringObject === undefined) {
              return false;
            }
            if (isStringObject(curr) === true) {
              if (typeof stringValueOfFn !== 'function') {
                return false;
              }
              const rawStr: unknown = REFLECT_APPLY(stringValueOfFn, curr, EMPTY_PROBE_ARGS);
              if (typeof rawStr !== 'string' || rawStr.length > MAX_V8_HEADER_PROBE_STRING_LEN) {
                return false;
              }
            }
            continue;
          }
          if (
            isArrayBuffer?.(curr) === true ||
            isSharedArrayBuffer?.(curr) === true ||
            isArrayBufferView?.(curr) === true
          ) {
            if (!readSmallByteLengthSafe(curr)) {
              return false;
            }
            continue;
          }
          if (isMap?.(curr) === true) {
            if (typeof mapSizeGet !== 'function' || typeof mapEntriesFn !== 'function') {
              return false;
            }
            const sz: unknown = REFLECT_APPLY(mapSizeGet, curr, EMPTY_PROBE_ARGS);
            if (typeof sz !== 'number' || sz > MAX_V8_HEADER_PROBE_PROPS) {
              return false;
            }
            const iter = REFLECT_APPLY(mapEntriesFn, curr, EMPTY_PROBE_ARGS);
            let step = iter.next();
            while (!step.done) {
              const pair = step.value;
              for (let j = 0; j < 2; j += 1) {
                const elem: unknown = pair[j];
                if (typeof elem === 'string' && elem.length > MAX_V8_HEADER_PROBE_STRING_LEN) {
                  return false;
                }
                if (typeof elem === 'object' && elem !== null) {
                  stack.push(elem);
                }
              }
              step = iter.next();
            }
            continue;
          }
          if (isSet?.(curr) === true) {
            if (typeof setSizeGet !== 'function' || typeof setValuesFn !== 'function') {
              return false;
            }
            const sz: unknown = REFLECT_APPLY(setSizeGet, curr, EMPTY_PROBE_ARGS);
            if (typeof sz !== 'number' || sz > MAX_V8_HEADER_PROBE_PROPS) {
              return false;
            }
            const iter = REFLECT_APPLY(setValuesFn, curr, EMPTY_PROBE_ARGS);
            let step = iter.next();
            while (!step.done) {
              const elem: unknown = step.value;
              if (typeof elem === 'string' && elem.length > MAX_V8_HEADER_PROBE_STRING_LEN) {
                return false;
              }
              if (typeof elem === 'object' && elem !== null) {
                stack.push(elem);
              }
              step = iter.next();
            }
            continue;
          }
          if (Array.isArray(curr) && curr.length > MAX_V8_HEADER_PROBE_PROPS) {
            return false;
          }
        }
        const names = Object.getOwnPropertyNames(curr);
        if (names.length > MAX_V8_HEADER_PROBE_PROPS) {
          return false;
        }
        for (let i = 0; i < names.length; i += 1) {
          const desc = Object.getOwnPropertyDescriptor(curr, names[i]!);
          if (desc === undefined || !desc.enumerable) {
            continue;
          }
          if (!('value' in desc)) {
            // Enumerable accessor (getter/setter): abort so DefaultSerializer never invokes user getter.
            return false;
          }
          const v: unknown = desc.value;
          if (v === null || v === undefined) {
            continue;
          }
          const t = typeof v;
          if (
            t === 'boolean' ||
            t === 'number' ||
            t === 'bigint' ||
            t === 'symbol' ||
            t === 'function'
          ) {
            continue;
          }
          if (t === 'string') {
            if ((v as string).length > MAX_V8_HEADER_PROBE_STRING_LEN) {
              return false;
            }
            continue;
          }
          if (t === 'object') {
            stack.push(v as object);
          }
        }
      }
      return true;
    } catch {
      return false;
    }
  };
}

const V8_PROBE_UNCLONEABLE_SYMBOL: symbol = Symbol('v8-header-probe');

function makeIteratorAndV8SlotBrandProbe(
  utilByName: Readonly<Record<string, ExoticObjectPredicate | undefined>>,
): ExoticObjectPredicate | null {
  const DefaultSerializerCtor = loadNodeV8DefaultSerializer();
  if (DefaultSerializerCtor === null) {
    return null;
  }
  let headerLen: number;
  let plainObjectTag: number;
  try {
    const emptySer = new DefaultSerializerCtor();
    emptySer.writeHeader();
    headerLen = emptySer.releaseBuffer().length;
    const plainSer = new DefaultSerializerCtor();
    plainSer.writeHeader();
    plainSer.writeValue({});
    const plainBuf = plainSer.releaseBuffer();
    if (headerLen <= 0 || plainBuf.length <= headerLen) {
      return null;
    }
    plainObjectTag = plainBuf[headerLen]!;
  } catch {
    return null;
  }
  const isSafeForHeaderProbe = makeSafeForV8HeaderProbePredicate(utilByName);
  const runHeaderCheck = (target: object): boolean => {
    const serializer = new DefaultSerializerCtor();
    serializer.writeHeader();
    try {
      serializer.writeValue(target);
    } catch {
      // Expected on uncloneable properties (functions/symbols/proxies) or non-JS_OBJECT_TYPE slots
    }
    const buf = serializer.releaseBuffer();
    return buf.length <= headerLen || buf[headerLen] !== plainObjectTag;
  };
  return (value: unknown): boolean => {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    try {
      // Phase 1 has already verified `value` is not a Proxy or util.types exotic object.
      const enumKeys = Object.keys(value);
      if (enumKeys.length === 0) {
        return runHeaderCheck(value);
      }
      const k0 = enumKeys[0]!;
      const desc0 = Object.getOwnPropertyDescriptor(value, k0);
      if (
        desc0 !== undefined &&
        (desc0.configurable === true || ('value' in desc0 && desc0.writable === true))
      ) {
        // O(1) zero-side-effect short-circuit: temporarily replace the first enumerable own key
        // with an uncloneable Symbol so plain JS_OBJECT_TYPE emits `0x6f` and aborts immediately
        // before invoking any getter or traversing Map/Set/deep subtrees, while any non-JS_OBJECT_TYPE
        // fails before emitting `0x6f` (even with own getters or thousands of properties).
        let patched = false;
        try {
          if (desc0.configurable === true) {
            Object.defineProperty(value, k0, {
              value: V8_PROBE_UNCLONEABLE_SYMBOL,
              enumerable: true,
              configurable: true,
              writable: true,
            });
          } else {
            Object.defineProperty(value, k0, { value: V8_PROBE_UNCLONEABLE_SYMBOL });
          }
          patched = true;
          return runHeaderCheck(value);
        } finally {
          if (patched) {
            if (desc0.configurable === true) {
              Object.defineProperty(value, k0, desc0);
            } else {
              Object.defineProperty(value, k0, { value: desc0.value });
            }
          }
        }
      }
      if (!Object.prototype.hasOwnProperty.call(value, '0') && Object.isExtensible(value)) {
        // When `k0` is non-configurable & non-writable (e.g. `Object.defineProperty(o, 'x', { enumerable: true, get })`)
        // on an extensible object, array index `'0'` precedes every other enumerable key in ES
        // OrdinaryOwnPropertyKeys / V8 ValueSerializer order, giving the same O(1) 0-getter-call abort.
        let addedSentinel = false;
        try {
          Object.defineProperty(value, '0', {
            value: V8_PROBE_UNCLONEABLE_SYMBOL,
            enumerable: true,
            configurable: true,
            writable: true,
          });
          addedSentinel = true;
          return runHeaderCheck(value);
        } finally {
          if (addedSentinel) {
            Reflect.deleteProperty(value, '0');
          }
        }
      }
      // Read-only fallback for frozen / non-extensible objects with non-configurable non-writable k0:
      // walk bounded graph (including Map/Set) and fail closed (`true`) on any non-configurable
      // getter or budget overflow so attackers cannot bypass with frozen getters or oversized graphs.
      if (!isSafeForHeaderProbe(value)) {
        return true;
      }
      return runHeaderCheck(value);
    } catch {
      return true;
    }
  };
}

function loadNativeBrandProbes(): readonly ExoticObjectPredicate[] {
  const root: object = globalThis;
  const candidates: readonly (ExoticObjectPredicate | null)[] = [
    makeGetterBrandProbe(root, ['URL'], 'href'),
    makeGetterBrandProbe(root, ['URLSearchParams'], 'size'),
    makeGetterBrandProbe(root, ['URLPattern'], 'protocol'),
    makeMethodBrandProbe(root, ['WeakRef'], 'deref'),
    makeMethodBrandProbe(root, ['FinalizationRegistry'], 'unregister', UNREGISTER_PROBE_ARGS),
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
    makeMessageChannelBrandProbe(root),
    makeGetterBrandProbe(root, ['BroadcastChannel'], 'name'),
    makeWebStreamBrandProbe(root),
    makeGetterBrandProbe(root, ['ReadableStream'], 'locked'),
    makeGetterBrandProbe(root, ['WritableStream'], 'locked'),
    makeGetterBrandProbe(root, ['WritableStreamDefaultWriter'], 'desiredSize'),
    makeGetterBrandProbe(root, ['TransformStream'], 'readable'),
    makeGetterBrandProbe(root, ['ByteLengthQueuingStrategy'], 'highWaterMark'),
    makeGetterBrandProbe(root, ['CountQueuingStrategy'], 'highWaterMark'),
    makeGetterBrandProbe(root, ['DOMException'], 'code'),
    makeGetterBrandProbe(root, ['TextEncoderStream'], 'encoding'),
    makeGetterBrandProbe(root, ['TextDecoderStream'], 'encoding'),
    makeGetterBrandProbe(root, ['CompressionStream'], 'readable'),
    makeGetterBrandProbe(root, ['DecompressionStream'], 'readable'),
    makeGetterBrandProbe(root, ['PerformanceEntry'], 'entryType'),
    makeGetterBrandProbe(root, ['PerformanceMark'], 'detail'),
    makeGetterBrandProbe(root, ['PerformanceMeasure'], 'detail'),
    makeGetterBrandProbe(root, ['Crypto'], 'subtle'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Memory'], 'buffer'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Table'], 'length'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Global'], 'value'),
    makeGetterBrandProbe(root, ['WebAssembly', 'Instance'], 'exports'),
    makeStaticMethodArgBrandProbe(root, ['WebAssembly', 'Module'], 'exports'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainDate'], 'year'),
    makeGetterBrandProbe(root, ['Temporal', 'Instant'], 'epochNanoseconds'),
    makeGetterBrandProbe(root, ['Temporal', 'Duration'], 'years'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainTime'], 'hour'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainDateTime'], 'year'),
    makeGetterBrandProbe(root, ['Temporal', 'ZonedDateTime'], 'epochNanoseconds'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainYearMonth'], 'year'),
    makeGetterBrandProbe(root, ['Temporal', 'PlainMonthDay'], 'monthCode'),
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
    makeIteratorAndV8SlotBrandProbe(NODE_UTIL_EXOTIC_INFO.byName),
  ];
  const probes: ExoticObjectPredicate[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const probe = candidates[i];
    if (probe !== null && probe !== undefined) {
      probes.push(probe);
    }
  }
  return probes;
}

const NODE_UTIL_EXOTIC_INFO = loadNodeUtilExoticInfo();
const NODE_UTIL_IS_PROXY: ExoticObjectPredicate | null = NODE_UTIL_EXOTIC_INFO.isProxy;
const EXOTIC_OBJECT_PREDICATES: readonly ExoticObjectPredicate[] = NODE_UTIL_EXOTIC_INFO.predicates;
const NATIVE_BRAND_PROBES: readonly ExoticObjectPredicate[] = loadNativeBrandProbes();

function isProxyObjectSafe(value: unknown): boolean {
  if (NODE_UTIL_IS_PROXY === null) {
    return false;
  }
  try {
    return NODE_UTIL_IS_PROXY(value);
  } catch {
    return false;
  }
}

function isLiveProxyObjectSafe(value: unknown): boolean {
  if (!isProxyObjectSafe(value)) {
    return false;
  }
  try {
    // ES IsArray inspects [[ProxyHandler]] / [[ProxyTarget]] internal slots directly
    // (0 handler traps) and throws TypeError on revoked Proxies.
    Array.isArray(value);
    return true;
  } catch {
    return false;
  }
}

function isNodeUtilExoticObject(value: object): boolean {
  for (let i = 0; i < EXOTIC_OBJECT_PREDICATES.length; i += 1) {
    if (EXOTIC_OBJECT_PREDICATES[i]!(value)) {
      return true;
    }
  }
  return false;
}

function matchesNativeBrandProbe(value: object): boolean {
  for (let i = 0; i < NATIVE_BRAND_PROBES.length; i += 1) {
    if (NATIVE_BRAND_PROBES[i]!(value)) {
      return true;
    }
  }
  return false;
}

function isPlainSubRecord(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) {
    return false;
  }
  try {
    // Phase 1 (pure V8 C++ internal slots & own-property checks; 0 Proxy traps):
    // Reject value or any prototype-chain node that is a Proxy / V8 exotic object,
    // defines constructor / Symbol.toStringTag, or exceeds depth 16 BEFORE running
    // any JS brand probe that could walk up to a prototype Proxy.
    if (
      isNodeUtilExoticObject(value) ||
      Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
    ) {
      return false;
    }
    let proto: unknown = Object.getPrototypeOf(value);
    let depth = 0;
    let chainProtos: object[] | null = null;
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
      if (chainProtos === null) {
        chainProtos = [proto];
      } else {
        chainProtos.push(proto);
      }
      proto = Object.getPrototypeOf(proto);
    }
    // Phase 2 (JS native brand probes): safe once value and its entire prototype
    // chain are verified free of Proxies and V8 exotic objects.
    if (matchesNativeBrandProbe(value)) {
      return false;
    }
    if (chainProtos !== null) {
      for (let i = 0; i < chainProtos.length; i += 1) {
        if (matchesNativeBrandProbe(chainProtos[i]!)) {
          return false;
        }
      }
    }
  } catch {
    return false;
  }
  return true;
}

interface OwnSubRecordRead {
  readonly record: Record<string, unknown> | null;
  readonly invalid: boolean;
  readonly raw: unknown;
}

function readOwnSubRecordChecked(
  obj: Record<string, unknown> | null,
  key: string,
): OwnSubRecordRead {
  const prop = readOwnPropSafe(obj, key);
  if (prop.threw) {
    return { record: null, invalid: true, raw: '<thrown>' };
  }
  if (!prop.present) {
    return { record: null, invalid: false, raw: undefined };
  }
  const raw = prop.value;
  if (raw === undefined || raw === null) {
    return { record: null, invalid: false, raw };
  }
  if (!isPlainSubRecord(raw)) {
    return { record: null, invalid: true, raw };
  }
  return { record: raw, invalid: false, raw };
}

function isValidSpreadSampleCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function formatThresholdPct(threshold: number, maxDecimals = 2): string {
  const pct = threshold * 100;
  if (!Number.isFinite(pct)) {
    return 'n/a';
  }
  const rounded = Number(pct.toFixed(maxDecimals));
  return `${rounded}%`;
}

function countDecimalPlaces(pctLabel: string): number {
  const dotIdx = pctLabel.indexOf('.');
  if (dotIdx === -1) {
    return 0;
  }
  const pctIdx = pctLabel.indexOf('%', dotIdx);
  return (pctIdx === -1 ? pctLabel.length : pctIdx) - dotIdx - 1;
}

function formatExceededRatioAndThreshold(
  ratio: number,
  threshold: number,
): { readonly ratioText: string; readonly thresholdText: string } {
  if (!Number.isFinite(ratio)) {
    return {
      ratioText: formatSpreadRatioPct(ratio),
      thresholdText: formatThresholdPct(threshold),
    };
  }
  const ratioPct = ratio * 100;
  const thresholdPct = threshold * 100;
  let thresholdMaxDecimals = 2;
  let thresholdText = formatThresholdPct(threshold, thresholdMaxDecimals);
  let ratioDecimals = Math.max(1, countDecimalPlaces(thresholdText));
  while (
    ratioDecimals < 6 &&
    Number(ratioPct.toFixed(ratioDecimals)) <= Number(thresholdPct.toFixed(thresholdMaxDecimals))
  ) {
    ratioDecimals += 1;
    if (ratioDecimals > thresholdMaxDecimals) {
      thresholdMaxDecimals = ratioDecimals;
      thresholdText = formatThresholdPct(threshold, thresholdMaxDecimals);
    }
  }
  return {
    ratioText: `${ratioPct.toFixed(ratioDecimals)}%`,
    thresholdText,
  };
}

interface OwnFlagRead {
  readonly present: boolean;
  readonly value: unknown;
}

interface MetricSpreadInspection {
  readonly validSamples: boolean;
  readonly hasOwnCount: boolean;
  readonly count: unknown;
  readonly hasInvalidCount: boolean;
  readonly ratioExceeded: boolean;
  readonly reportedRatioExceeded: boolean;
  readonly derivedRatioExceeded: boolean;
  readonly hasNonPositive: boolean;
  readonly hasInvalidRatio: boolean;
  readonly hasMissingRatio: boolean;
  readonly hasRatioMismatch: boolean;
  readonly hasInvalidSample: boolean;
  readonly hasInvalidSampleValue: boolean;
  readonly hasInvertedBounds: boolean;
  readonly hasInsufficientCountBoundsMismatch: boolean;
  readonly hasNegativeBound: boolean;
  readonly ratio: unknown;
  readonly metricFlag: OwnFlagRead;
  readonly derivedRatio: number | null;
  readonly derivedMaxRatio: number | null;
  readonly isDerivedLowerBound: boolean;
  readonly ratioExceedsDerivedMax: boolean;
  readonly hasOwnMin: boolean;
  readonly min: unknown;
  readonly hasOwnMedian: boolean;
  readonly median: unknown;
  readonly hasOwnMax: boolean;
  readonly max: unknown;
}

function readOwnFlagProp(obj: Record<string, unknown> | null, key: string): OwnFlagRead {
  const prop = readOwnPropSafe(obj, key);
  if (prop.threw) {
    return { present: true, value: '<thrown>' };
  }
  if (!prop.present) {
    return { present: false, value: undefined };
  }
  return { present: true, value: prop.value };
}

const DEFAULT_COMPARABLE_SPREAD_THRESHOLDS: ComparableSpreadThresholds =
  resolveComparableSpreadThresholds();

interface EffectiveComparableSpreadThresholds {
  readonly thresholds: ComparableSpreadThresholds;
  readonly ownThresholdsPresent: boolean;
  readonly ownThresholdsInvalid: boolean;
  readonly callerOverridePresent: boolean;
  readonly callerOverrideInvalid: boolean;
}

function isValidPositiveThresholdRatio(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function readValidComparableSpreadThresholdsFromRecord(
  raw: Record<string, unknown> | null,
): ComparableSpreadThresholds | null {
  if (raw === null) {
    return null;
  }
  const p50 = readOwnRecordProp(raw, 'p50');
  const p95 = readOwnRecordProp(raw, 'p95');
  const p99 = readOwnRecordProp(raw, 'p99');
  if (
    !isValidPositiveThresholdRatio(p50) ||
    !isValidPositiveThresholdRatio(p95) ||
    !isValidPositiveThresholdRatio(p99)
  ) {
    return null;
  }
  if (p95 < p50 || p99 < p95) {
    return null;
  }
  return { p50, p95, p99 };
}

function tightenToDefaultThresholds(
  base: ComparableSpreadThresholds,
): ComparableSpreadThresholds {
  return {
    p50: Math.min(base.p50, DEFAULT_COMPARABLE_SPREAD_THRESHOLDS.p50),
    p95: Math.min(base.p95, DEFAULT_COMPARABLE_SPREAD_THRESHOLDS.p95),
    p99: Math.min(base.p99, DEFAULT_COMPARABLE_SPREAD_THRESHOLDS.p99),
  };
}

function isNonDefaultComparableSpreadThresholds(thresholds: ComparableSpreadThresholds): boolean {
  return (
    thresholds.p50 !== DEFAULT_COMPARABLE_SPREAD_THRESHOLDS.p50 ||
    thresholds.p95 !== DEFAULT_COMPARABLE_SPREAD_THRESHOLDS.p95 ||
    thresholds.p99 !== DEFAULT_COMPARABLE_SPREAD_THRESHOLDS.p99
  );
}

function formatComparableSpreadThresholdSummary(thresholds: ComparableSpreadThresholds): string {
  const summary = `p50:${formatThresholdPct(thresholds.p50)}/p95:${formatThresholdPct(thresholds.p95)}/p99:${formatThresholdPct(thresholds.p99)}`;
  if (isNonDefaultComparableSpreadThresholds(thresholds) && summary === 'p50:15%/p95:25%/p99:35%') {
    return `p50:${formatThresholdPct(thresholds.p50, 6)}/p95:${formatThresholdPct(thresholds.p95, 6)}/p99:${formatThresholdPct(thresholds.p99, 6)}`;
  }
  return summary;
}

function resolveEffectiveComparableSpreadThresholds(
  result: Record<string, unknown>,
  warnThresholdRatio?: number,
  options?: ComparableMultiRunSpreadOptions,
): EffectiveComparableSpreadThresholds {
  const thresholdsProp = readOwnPropSafe(result, 'thresholds');
  const ownThresholdsPresent = thresholdsProp.present;
  const thresholdsRec =
    thresholdsProp.present && !thresholdsProp.threw && isPlainSubRecord(thresholdsProp.value)
      ? thresholdsProp.value
      : null;
  const stored = readValidComparableSpreadThresholdsFromRecord(thresholdsRec);
  const ownThresholdsInvalid = ownThresholdsPresent && stored === null;

  const hasWarnArg = warnThresholdRatio !== undefined;
  const hasOptionsArg = options !== undefined;
  const callerOverridePresent = hasWarnArg || hasOptionsArg;

  const validWarnArg = hasWarnArg && isValidPositiveThresholdRatio(warnThresholdRatio);
  const invalidWarnArg = hasWarnArg && !validWarnArg;
  const optRec = isPlainSubRecord(options) ? options : null;
  const invalidOptionsArg = hasOptionsArg && optRec === null;
  const optP95Prop = readOwnPropSafe(optRec, 'tailP95WarnThresholdRatio');
  const rawOptP95 = optP95Prop.value;
  const validOptP95 =
    optP95Prop.present &&
    !optP95Prop.threw &&
    rawOptP95 !== undefined &&
    isValidPositiveThresholdRatio(rawOptP95);
  const invalidOptP95 =
    optP95Prop.threw || (optP95Prop.present && rawOptP95 !== undefined && !validOptP95);
  const optP99Prop = readOwnPropSafe(optRec, 'tailP99WarnThresholdRatio');
  const rawOptP99 = optP99Prop.value;
  const validOptP99 =
    optP99Prop.present &&
    !optP99Prop.threw &&
    rawOptP99 !== undefined &&
    isValidPositiveThresholdRatio(rawOptP99);
  const invalidOptP99 =
    optP99Prop.threw || (optP99Prop.present && rawOptP99 !== undefined && !validOptP99);
  const hasInvalidCallerField =
    invalidWarnArg || invalidOptionsArg || invalidOptP95 || invalidOptP99;

  const safeFallback =
    stored !== null ? tightenToDefaultThresholds(stored) : DEFAULT_COMPARABLE_SPREAD_THRESHOLDS;

  if (hasInvalidCallerField) {
    return {
      thresholds: safeFallback,
      ownThresholdsPresent,
      ownThresholdsInvalid,
      callerOverridePresent,
      callerOverrideInvalid: true,
    };
  }

  const base = stored ?? DEFAULT_COMPARABLE_SPREAD_THRESHOLDS;
  const p50 = validWarnArg ? warnThresholdRatio : base.p50;
  const p95 = validOptP95 ? rawOptP95 : Math.max(p50, base.p95);
  const p99 = validOptP99 ? rawOptP99 : Math.max(p50, p95, base.p99);
  const candidate: ComparableSpreadThresholds = { p50, p95, p99 };

  if (candidate.p95 < candidate.p50 || candidate.p99 < candidate.p95) {
    return {
      thresholds: safeFallback,
      ownThresholdsPresent,
      ownThresholdsInvalid,
      callerOverridePresent,
      callerOverrideInvalid: true,
    };
  }

  return {
    thresholds: candidate,
    ownThresholdsPresent,
    ownThresholdsInvalid,
    callerOverridePresent,
    callerOverrideInvalid: false,
  };
}

function isNonPositiveMetricSample(value: unknown): boolean {
  return typeof value === 'number' && !Number.isNaN(value) && value <= 0;
}

function isFiniteMetricSample(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatNonPositiveBounds(inspection: MetricSpreadInspection): string {
  const parts: string[] = [];
  if (inspection.hasOwnMin && isNonPositiveMetricSample(inspection.min)) {
    parts.push(`min=${safeScalarString(inspection.min)}ms <= 0ms`);
  }
  if (inspection.hasOwnMedian && isNonPositiveMetricSample(inspection.median)) {
    parts.push(`median=${safeScalarString(inspection.median)}ms <= 0ms`);
  }
  if (inspection.hasOwnMax && isNonPositiveMetricSample(inspection.max)) {
    parts.push(`max=${safeScalarString(inspection.max)}ms <= 0ms`);
  }
  return parts.join(', ');
}

function formatInvalidSampleMetric(name: string, inspection: MetricSpreadInspection): string {
  const fields: string[] = [];
  if (inspection.hasInvalidCount) {
    fields.push(
      inspection.hasOwnCount
        ? `count=<invalid> (got ${safeScalarString(inspection.count)})`
        : 'count=<missing>',
    );
  }
  const hasBoundIssue =
    inspection.hasInvalidSampleValue ||
    inspection.hasInvertedBounds ||
    inspection.hasInsufficientCountBoundsMismatch ||
    inspection.hasNegativeBound;
  if (
    !inspection.hasInvalidCount &&
    inspection.hasInsufficientCountBoundsMismatch &&
    !inspection.hasInvalidSampleValue &&
    !inspection.hasInvertedBounds
  ) {
    fields.push(`count=${safeScalarString(inspection.count)}`);
  }
  const includeMissingBounds =
    inspection.validSamples && !hasBoundIssue && inspection.hasInvalidSample;
  if (hasBoundIssue || includeMissingBounds) {
    if (inspection.hasOwnMin) {
      fields.push(`min=${safeScalarString(inspection.min)}ms`);
    } else if (includeMissingBounds) {
      fields.push('min=<missing>');
    }
    if (inspection.hasOwnMedian) {
      fields.push(`median=${safeScalarString(inspection.median)}ms`);
    } else if (includeMissingBounds) {
      fields.push('median=<missing>');
    }
    if (inspection.hasOwnMax) {
      fields.push(`max=${safeScalarString(inspection.max)}ms`);
    } else if (includeMissingBounds) {
      fields.push('max=<missing>');
    }
  }
  return `${name}(${fields.join(', ')})`;
}

function inspectMetricSpread(
  entry: Record<string, unknown> | null,
  metricThreshold: number,
  topGroupFlagPresent = false,
): MetricSpreadInspection {
  if (entry === null) {
    return {
      validSamples: false,
      hasOwnCount: false,
      count: undefined,
      hasInvalidCount: false,
      ratioExceeded: false,
      reportedRatioExceeded: false,
      derivedRatioExceeded: false,
      hasNonPositive: false,
      hasInvalidRatio: false,
      hasMissingRatio: false,
      hasRatioMismatch: false,
      hasInvalidSample: false,
      hasInvalidSampleValue: false,
      hasInvertedBounds: false,
      hasInsufficientCountBoundsMismatch: false,
      hasNegativeBound: false,
      ratio: undefined,
      metricFlag: { present: false, value: undefined },
      derivedRatio: null,
      derivedMaxRatio: null,
      isDerivedLowerBound: false,
      ratioExceedsDerivedMax: false,
      hasOwnMin: false,
      min: undefined,
      hasOwnMedian: false,
      median: undefined,
      hasOwnMax: false,
      max: undefined,
    };
  }
  const countProp = readOwnPropSafe(entry, 'count');
  const hasOwnCount = countProp.present;
  const count = countProp.threw ? '<thrown>' : countProp.value;
  const hasValidCount = hasOwnCount && !countProp.threw && isValidSpreadSampleCount(count);
  const hasInvalidCount = !hasValidCount;
  const validSamples = hasValidCount && count >= 2;
  const ratioProp = readOwnPropSafe(entry, 'spreadRatio');
  const hasOwnRatio = ratioProp.present;
  const ratio = ratioProp.threw ? '<thrown>' : ratioProp.value;
  const metricFlag = readOwnFlagProp(entry, 'highVarianceWarning');
  const hasOwnMetricFlag = metricFlag.present;
  const minProp = readOwnPropSafe(entry, 'min');
  const hasOwnMin = minProp.present;
  const min = minProp.threw ? '<thrown>' : minProp.value;
  const medianProp = readOwnPropSafe(entry, 'median');
  const hasOwnMedian = medianProp.present;
  const median = medianProp.threw ? '<thrown>' : medianProp.value;
  const maxProp = readOwnPropSafe(entry, 'max');
  const hasOwnMax = maxProp.present;
  const max = maxProp.threw ? '<thrown>' : maxProp.value;
  const hasNonPositive =
    (hasOwnMin && isNonPositiveMetricSample(min)) ||
    (hasOwnMedian && isNonPositiveMetricSample(median)) ||
    (hasOwnMax && isNonPositiveMetricSample(max));
  const hasInvalidSampleValue =
    (hasOwnMin && !isFiniteMetricSample(min)) ||
    (hasOwnMedian && !isFiniteMetricSample(median)) ||
    (hasOwnMax && !isFiniteMetricSample(max));
  const finiteMin = hasOwnMin && isFiniteMetricSample(min) ? min : null;
  const finiteMedian = hasOwnMedian && isFiniteMetricSample(median) ? median : null;
  const finiteMax = hasOwnMax && isFiniteMetricSample(max) ? max : null;
  const hasInvertedBounds =
    (finiteMin !== null && finiteMax !== null && finiteMax < finiteMin) ||
    (finiteMin !== null && finiteMedian !== null && finiteMedian < finiteMin) ||
    (finiteMedian !== null && finiteMax !== null && finiteMedian > finiteMax);
  const hasBaseInvalidSample = hasInvalidSampleValue || hasInvertedBounds;
  const hasMalformedOwnRatio =
    hasOwnRatio &&
    (typeof ratio !== 'number' ||
      Number.isNaN(ratio) ||
      ratio === Number.NEGATIVE_INFINITY ||
      (Number.isFinite(ratio) && ratio < 0));

  if (!validSamples) {
    const hasEmptyNonZeroBounds =
      hasValidCount &&
      count === 0 &&
      ((finiteMin !== null && finiteMin !== 0) ||
        (finiteMedian !== null && finiteMedian !== 0) ||
        (finiteMax !== null && finiteMax !== 0));
    const hasSingleUnequalBounds =
      hasValidCount &&
      count === 1 &&
      ((finiteMin !== null && finiteMax !== null && finiteMin !== finiteMax) ||
        (finiteMin !== null && finiteMedian !== null && finiteMin !== finiteMedian) ||
        (finiteMedian !== null && finiteMax !== null && finiteMedian !== finiteMax));
    const hasInsufficientCountBoundsMismatch = hasEmptyNonZeroBounds || hasSingleUnequalBounds;
    const hasNegativeBound =
      (finiteMin !== null && finiteMin < 0) ||
      (finiteMedian !== null && finiteMedian < 0) ||
      (finiteMax !== null && finiteMax < 0);
    const hasInsufficientCountRatioMismatch =
      hasValidCount &&
      hasOwnRatio &&
      !hasMalformedOwnRatio &&
      typeof ratio === 'number' &&
      ratio !== 0;
    const hasInvalidCountPosInfRatio =
      !hasValidCount && hasOwnRatio && ratio === Number.POSITIVE_INFINITY;
    return {
      validSamples: false,
      hasOwnCount,
      count,
      hasInvalidCount,
      ratioExceeded: false,
      reportedRatioExceeded: false,
      derivedRatioExceeded: false,
      hasNonPositive: false,
      hasInvalidRatio:
        hasMalformedOwnRatio || hasInsufficientCountRatioMismatch || hasInvalidCountPosInfRatio,
      hasMissingRatio: false,
      hasRatioMismatch: hasInsufficientCountRatioMismatch,
      hasInvalidSample:
        hasBaseInvalidSample || hasInsufficientCountBoundsMismatch || hasNegativeBound,
      hasInvalidSampleValue,
      hasInvertedBounds,
      hasInsufficientCountBoundsMismatch,
      hasNegativeBound,
      ratio,
      metricFlag,
      derivedRatio: hasInsufficientCountRatioMismatch ? 0 : null,
      derivedMaxRatio: null,
      isDerivedLowerBound: false,
      ratioExceedsDerivedMax: false,
      hasOwnMin,
      min,
      hasOwnMedian,
      median,
      hasOwnMax,
      max,
    };
  }

  const hasAllOwnBounds = hasOwnMin && hasOwnMedian && hasOwnMax;
  const hasAllValidPositiveOrderedBounds =
    finiteMin !== null &&
    finiteMedian !== null &&
    finiteMax !== null &&
    !hasNonPositive &&
    !hasBaseInvalidSample;
  const hasMinMaxOnlyBounds =
    finiteMin !== null &&
    finiteMedian === null &&
    finiteMax !== null &&
    !hasNonPositive &&
    !hasBaseInvalidSample;
  const hasMedianMaxOnlyBounds =
    finiteMin === null &&
    finiteMedian !== null &&
    finiteMax !== null &&
    !hasNonPositive &&
    !hasBaseInvalidSample;
  const hasMinMedianOnlyBounds =
    finiteMin !== null &&
    finiteMedian !== null &&
    finiteMax === null &&
    !hasNonPositive &&
    !hasBaseInvalidSample;

  let derivedRatio: number | null = null;
  let derivedMaxRatio: number | null = null;
  let isDerivedLowerBound = false;
  let minAllowedRatio = 0;
  let maxAllowedRatio = Number.POSITIVE_INFINITY;
  let maxPossibleRaw = Number.POSITIVE_INFINITY;
  const RATIO_HALF_ULP = 0.00005;

  if (hasAllValidPositiveOrderedBounds) {
    const diff = finiteMax - finiteMin;
    const rawDerived = Number.isFinite(diff)
      ? diff / finiteMedian
      : finiteMax / finiteMedian - finiteMin / finiteMedian;
    derivedRatio = Number.isFinite(rawDerived) ? rawDerived : Number.POSITIVE_INFINITY;
    const sampleHalfUlp = finiteMedian >= 0.001 ? 0.0005 : 0;
    const denomMax = Number.isFinite(finiteMedian + sampleHalfUlp)
      ? finiteMedian + sampleHalfUlp
      : finiteMedian;
    const minPossibleRaw = Math.max(0, diff - 2 * sampleHalfUlp) / denomMax;
    const maxDiff = diff + Math.min(finiteMin, sampleHalfUlp) + sampleHalfUlp;
    const minDenom = finiteMedian - sampleHalfUlp;
    maxPossibleRaw =
      minDenom > 0 && Number.isFinite(maxDiff) ? maxDiff / minDenom : Number.POSITIVE_INFINITY;
    const eps = Math.max(1e-11, (Number.isFinite(derivedRatio) ? derivedRatio : 0) * 1e-12);
    minAllowedRatio = Number.isFinite(minPossibleRaw)
      ? Math.max(0, minPossibleRaw - RATIO_HALF_ULP - eps)
      : Number.POSITIVE_INFINITY;
    maxAllowedRatio = Number.isFinite(maxPossibleRaw)
      ? maxPossibleRaw + RATIO_HALF_ULP + eps
      : Number.POSITIVE_INFINITY;
  } else if (hasMinMaxOnlyBounds) {
    isDerivedLowerBound = true;
    const diff = finiteMax - finiteMin;
    const rawLower = diff / finiteMax;
    derivedRatio = Number.isFinite(rawLower) ? rawLower : Number.POSITIVE_INFINITY;
    const rawUpper = diff / finiteMin;
    derivedMaxRatio = Number.isFinite(rawUpper) ? rawUpper : Number.POSITIVE_INFINITY;
    const uMin = finiteMin >= 0.001 ? 0.0005 : 0;
    const uMax = finiteMax >= 0.001 ? 0.0005 : 0;
    const minDenomMax = finiteMax - uMax;
    const minPossibleRaw = minDenomMax > 0 ? Math.max(0, diff - uMax - uMin) / minDenomMax : 0;
    const maxDiff = diff + uMax + Math.min(finiteMin, uMin);
    const minDenomMin = finiteMin - uMin;
    maxPossibleRaw =
      minDenomMin > 0 && Number.isFinite(maxDiff)
        ? maxDiff / minDenomMin
        : Number.POSITIVE_INFINITY;
    const epsLower = Math.max(1e-11, (Number.isFinite(derivedRatio) ? derivedRatio : 0) * 1e-12);
    const epsUpper = Math.max(
      1e-11,
      (Number.isFinite(derivedMaxRatio) ? derivedMaxRatio : 0) * 1e-12,
    );
    minAllowedRatio = Number.isFinite(minPossibleRaw)
      ? Math.max(0, minPossibleRaw - RATIO_HALF_ULP - epsLower)
      : Number.POSITIVE_INFINITY;
    maxAllowedRatio = Number.isFinite(maxPossibleRaw)
      ? maxPossibleRaw + RATIO_HALF_ULP + epsUpper
      : Number.POSITIVE_INFINITY;
  } else if (hasMedianMaxOnlyBounds) {
    isDerivedLowerBound = true;
    const diff = finiteMax - finiteMedian;
    const rawLower = diff / finiteMedian;
    derivedRatio = Number.isFinite(rawLower) ? rawLower : Number.POSITIVE_INFINITY;
    const uMed = finiteMedian >= 0.001 ? 0.0005 : 0;
    const uMax = finiteMax >= 0.001 ? 0.0005 : 0;
    const denomMax = Number.isFinite(finiteMedian + uMed) ? finiteMedian + uMed : finiteMedian;
    const minPossibleRaw = Math.max(0, diff - uMax - uMed) / denomMax;
    const eps = Math.max(1e-11, (Number.isFinite(derivedRatio) ? derivedRatio : 0) * 1e-12);
    minAllowedRatio = Number.isFinite(minPossibleRaw)
      ? Math.max(0, minPossibleRaw - RATIO_HALF_ULP - eps)
      : Number.POSITIVE_INFINITY;
  } else if (hasMinMedianOnlyBounds) {
    isDerivedLowerBound = true;
    const diff = finiteMedian - finiteMin;
    const rawLower = diff / finiteMedian;
    derivedRatio = Number.isFinite(rawLower) ? rawLower : Number.POSITIVE_INFINITY;
    const uMin = finiteMin >= 0.001 ? 0.0005 : 0;
    const uMed = finiteMedian >= 0.001 ? 0.0005 : 0;
    const minDenomMed = finiteMedian - uMed;
    const minPossibleRaw = minDenomMed > 0 ? Math.max(0, diff - uMed - uMin) / minDenomMed : 0;
    const eps = Math.max(1e-11, (Number.isFinite(derivedRatio) ? derivedRatio : 0) * 1e-12);
    minAllowedRatio = Number.isFinite(minPossibleRaw)
      ? Math.max(0, minPossibleRaw - RATIO_HALF_ULP - eps)
      : Number.POSITIVE_INFINITY;
  }

  const hasDerivableInterval =
    hasAllValidPositiveOrderedBounds ||
    hasMinMaxOnlyBounds ||
    hasMedianMaxOnlyBounds ||
    hasMinMedianOnlyBounds;
  const ratioExceedsDerivedMax =
    hasDerivableInterval &&
    hasOwnRatio &&
    typeof ratio === 'number' &&
    !hasMalformedOwnRatio &&
    ((Number.isFinite(ratio) && ratio > maxAllowedRatio) ||
      (ratio === Number.POSITIVE_INFINITY && Number.isFinite(maxPossibleRaw)));
  const hasRatioMismatch =
    hasDerivableInterval &&
    hasOwnRatio &&
    typeof ratio === 'number' &&
    !hasMalformedOwnRatio &&
    derivedRatio !== null &&
    (ratioExceedsDerivedMax || (Number.isFinite(ratio) && ratio < minAllowedRatio));

  const requireCompleteEvidence = hasOwnRatio || hasOwnMetricFlag || topGroupFlagPresent;
  const preliminaryMissingRatio =
    !hasOwnRatio && (hasAllValidPositiveOrderedBounds || requireCompleteEvidence);
  const preliminaryInvalidRatio =
    hasMalformedOwnRatio || preliminaryMissingRatio || hasRatioMismatch;

  const reportedRatioExceeded =
    typeof ratio === 'number' &&
    (ratio === Number.POSITIVE_INFINITY || (Number.isFinite(ratio) && ratio > metricThreshold));
  const derivedRatioExceeded =
    derivedRatio !== null &&
    (derivedRatio === Number.POSITIVE_INFINITY ||
      (Number.isFinite(derivedRatio) &&
        derivedRatio > metricThreshold &&
        (preliminaryInvalidRatio || minAllowedRatio > metricThreshold)));

  const effectiveRequireComplete = requireCompleteEvidence || derivedRatioExceeded;
  const hasMissingRatio =
    !hasOwnRatio && (hasAllValidPositiveOrderedBounds || effectiveRequireComplete);
  const hasInvalidRatio = hasMalformedOwnRatio || hasMissingRatio || hasRatioMismatch;
  const hasInvalidSample = hasBaseInvalidSample || (effectiveRequireComplete && !hasAllOwnBounds);
  const ratioExceeded = reportedRatioExceeded || derivedRatioExceeded;

  return {
    validSamples: true,
    hasOwnCount,
    count,
    hasInvalidCount: false,
    ratioExceeded,
    reportedRatioExceeded,
    derivedRatioExceeded,
    hasNonPositive,
    hasInvalidRatio,
    hasMissingRatio,
    hasRatioMismatch,
    hasInvalidSample,
    hasInvalidSampleValue,
    hasInvertedBounds,
    hasInsufficientCountBoundsMismatch: false,
    hasNegativeBound: false,
    ratio,
    metricFlag,
    derivedRatio,
    derivedMaxRatio,
    isDerivedLowerBound,
    ratioExceedsDerivedMax,
    hasOwnMin,
    min,
    hasOwnMedian,
    median,
    hasOwnMax,
    max,
  };
}

function formatDerivedMismatchTarget(inspection: MetricSpreadInspection): string {
  if (inspection.isDerivedLowerBound) {
    if (inspection.ratioExceedsDerivedMax && inspection.derivedMaxRatio !== null) {
      return `<=${formatSpreadRatioPct(inspection.derivedMaxRatio)}`;
    }
    return `>=${formatSpreadRatioPct(inspection.derivedRatio)}`;
  }
  return formatSpreadRatioPct(inspection.derivedRatio);
}

function formatFlaggedInvalidRatio(name: string, inspection: MetricSpreadInspection): string {
  if (inspection.hasMissingRatio) {
    if (inspection.derivedRatio === null) {
      return `${name}(spreadRatio=<missing>)`;
    }
    const op = inspection.isDerivedLowerBound ? '>=' : '=';
    return `${name}(spreadRatio=<missing>, derived${op}${formatSpreadRatioPct(inspection.derivedRatio)})`;
  }
  if (inspection.hasRatioMismatch) {
    return `${name}(spreadRatio=${formatSpreadRatioPct(inspection.ratio)} != derived ${formatDerivedMismatchTarget(inspection)})`;
  }
  return `${name}(spreadRatio=<invalid> (got ${safeScalarString(inspection.ratio)}))`;
}

function formatUnflaggedInvalidRatio(
  name: string,
  inspection: MetricSpreadInspection,
  flagSuffix: string,
): string {
  if (inspection.hasMissingRatio) {
    if (inspection.derivedRatio === null) {
      return `${name}(spreadRatio=<missing>${flagSuffix})`;
    }
    const op = inspection.isDerivedLowerBound ? '>=' : '=';
    return `${name}(spreadRatio=<missing>, derived${op}${formatSpreadRatioPct(inspection.derivedRatio)}${flagSuffix})`;
  }
  if (inspection.hasRatioMismatch) {
    return `${name}(spreadRatio=${formatSpreadRatioPct(inspection.ratio)} != derived ${formatDerivedMismatchTarget(inspection)}${flagSuffix})`;
  }
  return `${name}(spreadRatio=<invalid> (got ${safeScalarString(inspection.ratio)})${flagSuffix})`;
}

function resolveAggregateHighVarianceLabel(
  topLevel: OwnFlagRead,
  subFlags: readonly OwnFlagRead[],
  requiredFalseFlags: readonly OwnFlagRead[],
  metricForcedHighVariance = false,
  metricInvalid = false,
): string {
  if (metricForcedHighVariance || topLevel.value === true) {
    return 'true';
  }
  for (let i = 0; i < subFlags.length; i += 1) {
    if (subFlags[i]!.value === true) {
      return 'true';
    }
  }
  if (topLevel.present && typeof topLevel.value !== 'boolean') {
    return '<invalid>';
  }
  for (let i = 0; i < subFlags.length; i += 1) {
    const flag = subFlags[i]!;
    if (flag.present && typeof flag.value !== 'boolean') {
      return '<invalid>';
    }
  }
  if (metricInvalid) {
    return '<invalid>';
  }
  if (topLevel.value === false) {
    return 'false';
  }
  if (requiredFalseFlags.length > 0 && requiredFalseFlags.every((flag) => flag.value === false)) {
    return 'false';
  }
  return 'n/a';
}

export function formatComparableHighVarianceWarning(
  result: ComparableMultiRunSpreadResult,
  warnThresholdRatio?: number,
  options?: ComparableMultiRunSpreadOptions,
): string | null {
  if (isLiveProxyObjectSafe(result)) {
    return '[MultiRunSpread] HIGH VARIANCE WARNING: invalid result (<invalid result: proxy>) — cross-build attribution requires interleaved A/B re-test.';
  }
  if (!isPlainRecord(result)) {
    return null;
  }
  if (!isPlainSubRecord(result)) {
    const kind = isProxyObjectSafe(result) ? 'proxy' : 'non-plain-object';
    return `[MultiRunSpread] HIGH VARIANCE WARNING: invalid result (<invalid result: ${kind}>) — cross-build attribution requires interleaved A/B re-test.`;
  }
  const spreadRead = readOwnSubRecordChecked(result, 'spread');
  const simActiveSpreadRead = readOwnSubRecordChecked(result, 'simActiveSpread');
  const tailSpreadRead = readOwnSubRecordChecked(result, 'tailSpread');
  const tailP95Read = readOwnSubRecordChecked(tailSpreadRead.record, 'p95');
  const tailP99Read = readOwnSubRecordChecked(tailSpreadRead.record, 'p99');
  const simTailSpreadRead = readOwnSubRecordChecked(result, 'simActiveTailSpread');
  const simTailP95Read = readOwnSubRecordChecked(simTailSpreadRead.record, 'p95');
  const simTailP99Read = readOwnSubRecordChecked(simTailSpreadRead.record, 'p99');

  const resolved = resolveEffectiveComparableSpreadThresholds(
    result,
    warnThresholdRatio,
    options,
  );
  const { thresholds } = resolved;
  const metrics: readonly (readonly [
    string,
    OwnSubRecordRead,
    number,
    'p50' | 'tail',
  ])[] = [
    ['p50', spreadRead, thresholds.p50, 'p50'],
    ['p95', tailP95Read, thresholds.p95, 'tail'],
    ['p99', tailP99Read, thresholds.p99, 'tail'],
    ['simActive.p50', simActiveSpreadRead, thresholds.p50, 'p50'],
    ['simActive.p95', simTailP95Read, thresholds.p95, 'tail'],
    ['simActive.p99', simTailP99Read, thresholds.p99, 'tail'],
  ];

  const topP50Flag = readOwnFlagProp(result, 'p50HighVarianceWarning');
  const topTailFlag = readOwnFlagProp(result, 'tailHighVarianceWarning');
  const topP50Warning = topP50Flag.value === true;
  const topTailWarning = topTailFlag.value === true;

  const ratioExceededParts: string[] = [];
  const nonPositiveParts: string[] = [];
  const invalidSampleParts: string[] = [];
  const invalidRatioParts: string[] = [];
  const flaggedOnlyParts: string[] = [];
  const unflaggedMismatchParts: string[] = [];
  const invalidFlagParts: string[] = [];

  if (resolved.ownThresholdsInvalid) {
    invalidFlagParts.push('thresholds=<invalid>');
  }
  if (resolved.callerOverrideInvalid) {
    invalidFlagParts.push('override=<invalid>');
  }
  if (topP50Flag.present && typeof topP50Flag.value !== 'boolean') {
    invalidFlagParts.push(
      `p50HighVarianceWarning=<invalid> (got ${safeScalarString(topP50Flag.value)})`,
    );
  }
  if (topTailFlag.present && typeof topTailFlag.value !== 'boolean') {
    invalidFlagParts.push(
      `tailHighVarianceWarning=<invalid> (got ${safeScalarString(topTailFlag.value)})`,
    );
  }

  let anyMetricWarning = false;
  let hasP50Section = false;
  let hasTailSection = false;
  const markMetricSection = (group: 'p50' | 'tail'): void => {
    if (group === 'p50') {
      hasP50Section = true;
    } else {
      hasTailSection = true;
    }
  };
  if (tailSpreadRead.invalid) {
    invalidSampleParts.push(
      `tailSpread(entry=<invalid>, got ${safeScalarString(tailSpreadRead.raw)})`,
    );
    markMetricSection('tail');
  }
  if (simTailSpreadRead.invalid) {
    invalidSampleParts.push(
      `simActiveTailSpread(entry=<invalid>, got ${safeScalarString(simTailSpreadRead.raw)})`,
    );
    markMetricSection('tail');
  }
  const inspections: (MetricSpreadInspection | null)[] = new Array<MetricSpreadInspection | null>(
    metrics.length,
  ).fill(null);
  for (let i = 0; i < metrics.length; i += 1) {
    const [name, entryRead, metricThreshold, group] = metrics[i]!;
    if (entryRead.invalid) {
      invalidSampleParts.push(
        `${name}(entry=<invalid>, got ${safeScalarString(entryRead.raw)})`,
      );
      markMetricSection(group);
      continue;
    }
    const entry = entryRead.record;
    if (entry === null) {
      continue;
    }
    const inspection = inspectMetricSpread(
      entry,
      metricThreshold,
      group === 'p50' ? topP50Flag.present : topTailFlag.present,
    );
    inspections[i] = inspection;
    const metricFlag = inspection.metricFlag;
    if (metricFlag.present && typeof metricFlag.value !== 'boolean') {
      invalidFlagParts.push(
        `${name}.highVarianceWarning=<invalid> (got ${safeScalarString(metricFlag.value)})`,
      );
    }
    if (inspection.hasInvalidSample || inspection.hasInvalidCount) {
      invalidSampleParts.push(formatInvalidSampleMetric(name, inspection));
      markMetricSection(group);
    }
    if (metricFlag.value === true) {
      anyMetricWarning = true;
      if (!inspection.validSamples) {
        if (inspection.hasInvalidRatio) {
          invalidRatioParts.push(formatFlaggedInvalidRatio(name, inspection));
        }
        flaggedOnlyParts.push(
          `${name}(count=${safeScalarString(inspection.count)}, spreadRatio=${formatSpreadRatioPct(inspection.ratio)})`,
        );
        markMetricSection(group);
        continue;
      }
      if (inspection.hasNonPositive) {
        nonPositiveParts.push(
          `${name}(${formatNonPositiveBounds(inspection)}, spreadRatio=${formatSpreadRatioPct(inspection.ratio)})`,
        );
        markMetricSection(group);
      }
      if (inspection.reportedRatioExceeded) {
        const { ratioText, thresholdText } = formatExceededRatioAndThreshold(
          inspection.ratio as number,
          metricThreshold,
        );
        ratioExceededParts.push(`${name}=${ratioText} (> ${thresholdText})`);
        markMetricSection(group);
        if (inspection.hasRatioMismatch) {
          invalidRatioParts.push(formatFlaggedInvalidRatio(name, inspection));
        }
      } else if (inspection.derivedRatioExceeded) {
        const { ratioText, thresholdText } = formatExceededRatioAndThreshold(
          inspection.derivedRatio as number,
          metricThreshold,
        );
        ratioExceededParts.push(
          `${name}(derived${inspection.isDerivedLowerBound ? '>=' : '='}${ratioText} > ${thresholdText})`,
        );
        markMetricSection(group);
        if (inspection.hasInvalidRatio) {
          invalidRatioParts.push(formatFlaggedInvalidRatio(name, inspection));
        }
      } else {
        if (inspection.hasInvalidRatio) {
          invalidRatioParts.push(formatFlaggedInvalidRatio(name, inspection));
          markMetricSection(group);
        }
        if (
          !inspection.hasNonPositive &&
          !inspection.hasInvalidSample &&
          ((typeof inspection.ratio === 'number' &&
            Number.isFinite(inspection.ratio) &&
            inspection.ratio >= 0) ||
            (inspection.ratio === undefined && !inspection.hasInvalidRatio))
        ) {
          flaggedOnlyParts.push(`${name}(spreadRatio=${formatSpreadRatioPct(inspection.ratio)})`);
          markMetricSection(group);
        }
      }
    } else if (inspection.validSamples) {
      const flagSuffix = metricFlag.present
        ? `, highVarianceWarning=${typeof metricFlag.value === 'boolean' ? String(metricFlag.value) : '<invalid>'}`
        : '';
      if (inspection.reportedRatioExceeded) {
        const { ratioText, thresholdText } = formatExceededRatioAndThreshold(
          inspection.ratio as number,
          metricThreshold,
        );
        unflaggedMismatchParts.push(
          `${name}(spreadRatio=${ratioText} > ${thresholdText}${flagSuffix})`,
        );
        markMetricSection(group);
        if (inspection.hasRatioMismatch) {
          unflaggedMismatchParts.push(formatUnflaggedInvalidRatio(name, inspection, flagSuffix));
        }
      } else if (inspection.derivedRatioExceeded) {
        const { ratioText: derivedText, thresholdText } = formatExceededRatioAndThreshold(
          inspection.derivedRatio as number,
          metricThreshold,
        );
        const ratioReason = inspection.hasMissingRatio
          ? 'spreadRatio=<missing>'
          : inspection.hasRatioMismatch
            ? `spreadRatio=${formatSpreadRatioPct(inspection.ratio)} != derived`
            : `spreadRatio=<invalid> (got ${safeScalarString(inspection.ratio)})`;
        unflaggedMismatchParts.push(
          `${name}(derived${inspection.isDerivedLowerBound ? '>=' : '='}${derivedText} > ${thresholdText}, ${ratioReason}${flagSuffix})`,
        );
        markMetricSection(group);
      }
      if (inspection.hasNonPositive) {
        unflaggedMismatchParts.push(
          `${name}(${formatNonPositiveBounds(inspection)}, spreadRatio=${formatSpreadRatioPct(inspection.ratio)}${flagSuffix})`,
        );
        markMetricSection(group);
      }
      if (
        !inspection.reportedRatioExceeded &&
        !inspection.derivedRatioExceeded &&
        inspection.hasInvalidRatio
      ) {
        unflaggedMismatchParts.push(formatUnflaggedInvalidRatio(name, inspection, flagSuffix));
        markMetricSection(group);
      }
    } else if (inspection.hasInvalidRatio) {
      const flagSuffix = metricFlag.present
        ? `, highVarianceWarning=${typeof metricFlag.value === 'boolean' ? String(metricFlag.value) : '<invalid>'}`
        : '';
      unflaggedMismatchParts.push(formatUnflaggedInvalidRatio(name, inspection, flagSuffix));
      markMetricSection(group);
    }
  }

  if (
    !topP50Warning &&
    !topTailWarning &&
    !anyMetricWarning &&
    invalidSampleParts.length === 0 &&
    invalidRatioParts.length === 0 &&
    unflaggedMismatchParts.length === 0 &&
    invalidFlagParts.length === 0
  ) {
    return null;
  }

  const hasAnySectionBeforeTopFallback =
    ratioExceededParts.length > 0 ||
    nonPositiveParts.length > 0 ||
    invalidSampleParts.length > 0 ||
    invalidRatioParts.length > 0 ||
    flaggedOnlyParts.length > 0 ||
    unflaggedMismatchParts.length > 0 ||
    invalidFlagParts.length > 0;
  if (hasAnySectionBeforeTopFallback) {
    if (topP50Warning && !hasP50Section) {
      flaggedOnlyParts.push('p50HighVarianceWarning=true');
    }
    if (topTailWarning && !hasTailSection) {
      flaggedOnlyParts.push('tailHighVarianceWarning=true');
    }
  }

  const sections: string[] = [];
  if (ratioExceededParts.length > 0) {
    sections.push(ratioExceededParts.join(', '));
  }
  if (nonPositiveParts.length > 0) {
    sections.push(`non-positive sample(s): ${nonPositiveParts.join(', ')}`);
  }
  if (invalidSampleParts.length > 0) {
    sections.push(`invalid sample(s): ${invalidSampleParts.join(', ')}`);
  }
  if (invalidRatioParts.length > 0) {
    sections.push(`invalid ratio(s): ${invalidRatioParts.join(', ')}`);
  }
  if (flaggedOnlyParts.length > 0) {
    sections.push(`flagged metric(s): ${flaggedOnlyParts.join(', ')}`);
  }
  if (unflaggedMismatchParts.length > 0) {
    sections.push(`unflagged mismatch(es): ${unflaggedMismatchParts.join(', ')}`);
  }
  if (invalidFlagParts.length > 0) {
    sections.push(`invalid flag(s): ${invalidFlagParts.join(', ')}`);
  }
  if (sections.length > 0) {
    const onlyFlaggedOnly =
      sections.length === 1 &&
      flaggedOnlyParts.length > 0 &&
      ratioExceededParts.length === 0 &&
      nonPositiveParts.length === 0 &&
      invalidSampleParts.length === 0 &&
      invalidRatioParts.length === 0 &&
      unflaggedMismatchParts.length === 0 &&
      invalidFlagParts.length === 0;
    if (onlyFlaggedOnly) {
      const activeFlags: string[] = [];
      if (topP50Warning) {
        activeFlags.push('p50HighVarianceWarning=true');
      }
      if (inspections[0]?.metricFlag.value === true) {
        activeFlags.push('highVarianceWarning=true');
      }
      if (topTailWarning) {
        activeFlags.push('tailHighVarianceWarning=true');
      }
      if (activeFlags.length === 0) {
        activeFlags.push('metricHighVarianceWarning=true');
      }
      const thresholdSummary = formatComparableSpreadThresholdSummary(thresholds);
      return `[MultiRunSpread] HIGH VARIANCE WARNING: flagged metric(s): ${flaggedOnlyParts.join(', ')} (${activeFlags.join(', ')}; thresholds=${thresholdSummary}) — cross-build attribution requires interleaved A/B re-test.`;
    }
    return `[MultiRunSpread] HIGH VARIANCE WARNING: ${sections.join('; ')} — cross-build attribution requires interleaved A/B re-test.`;
  }

  const flaggedMetrics: string[] = [];
  for (let i = 0; i < metrics.length; i += 1) {
    const [name] = metrics[i]!;
    const inspection = inspections[i] ?? null;
    if (inspection !== null && inspection.metricFlag.value === true) {
      flaggedMetrics.push(`${name}(spreadRatio=${formatSpreadRatioPct(inspection.ratio)})`);
    }
  }
  const thresholdSummary = formatComparableSpreadThresholdSummary(thresholds);
  if (flaggedMetrics.length === 0) {
    if (topP50Warning && topTailWarning) {
      return `[MultiRunSpread] HIGH VARIANCE WARNING: p50 & tail variance flagged (p50HighVarianceWarning=true, tailHighVarianceWarning=true; thresholds=${thresholdSummary}) — cross-build attribution requires interleaved A/B re-test.`;
    }
    if (topP50Warning) {
      return `[MultiRunSpread] HIGH VARIANCE WARNING: p50 variance flagged (p50HighVarianceWarning=true; thresholds=${thresholdSummary}) — cross-build attribution requires interleaved A/B re-test.`;
    }
    if (topTailWarning) {
      return `[MultiRunSpread] HIGH VARIANCE WARNING: tail variance flagged (tailHighVarianceWarning=true; thresholds=${thresholdSummary}) — cross-build attribution requires interleaved A/B re-test.`;
    }
  }
  const activeFlags: string[] = [];
  if (topP50Warning) {
    activeFlags.push('p50HighVarianceWarning=true');
  }
  if (inspections[0]?.metricFlag.value === true) {
    activeFlags.push('highVarianceWarning=true');
  }
  if (topTailWarning) {
    activeFlags.push('tailHighVarianceWarning=true');
  }
  if (activeFlags.length === 0) {
    activeFlags.push('metricHighVarianceWarning=true');
  }
  return `[MultiRunSpread] HIGH VARIANCE WARNING: flagged metric(s) ${flaggedMetrics.join(', ')} (${activeFlags.join(', ')}; thresholds=${thresholdSummary}) — cross-build attribution requires interleaved A/B re-test.`;
}

export function formatComparableMultiRunSpreadSummary(
  result: ComparableMultiRunSpreadResult,
  warnThresholdRatio?: number,
  options?: ComparableMultiRunSpreadOptions,
): string {
  if (isLiveProxyObjectSafe(result)) {
    return '[MultiRunSpread] <invalid result: proxy>';
  }
  if (!isPlainRecord(result)) {
    const kind = result === null ? 'null' : safeIsArray(result) ? 'array' : typeof result;
    return `[MultiRunSpread] <invalid result: ${kind}>`;
  }
  if (!isPlainSubRecord(result)) {
    const kind = isProxyObjectSafe(result) ? 'proxy' : 'non-plain-object';
    return `[MultiRunSpread] <invalid result: ${kind}>`;
  }
  const spreadRead = readOwnSubRecordChecked(result, 'spread');
  const spread = spreadRead.record;
  const simActiveSpreadRead = readOwnSubRecordChecked(result, 'simActiveSpread');
  const simActiveSpread = simActiveSpreadRead.record;
  const hasOwnSimActiveSpread =
    simActiveSpreadRead.invalid || simActiveSpreadRead.raw !== undefined;
  const tailSpreadRead = readOwnSubRecordChecked(result, 'tailSpread');
  const tailSpread = tailSpreadRead.record;
  const tailP95Read = readOwnSubRecordChecked(tailSpread, 'p95');
  const tailP95 = tailP95Read.record;
  const tailP99Read = readOwnSubRecordChecked(tailSpread, 'p99');
  const tailP99 = tailP99Read.record;
  const simTailSpreadRead = readOwnSubRecordChecked(result, 'simActiveTailSpread');
  const simTailSpread = simTailSpreadRead.record;
  const hasOwnSimTailSpread =
    simTailSpreadRead.invalid || simTailSpreadRead.raw !== undefined;
  const simTailP95Read = readOwnSubRecordChecked(simTailSpread, 'p95');
  const simTailP95 = simTailP95Read.record;
  const simTailP99Read = readOwnSubRecordChecked(simTailSpread, 'p99');
  const simTailP99 = simTailP99Read.record;
  const resolved = resolveEffectiveComparableSpreadThresholds(result, warnThresholdRatio, options);
  const { thresholds } = resolved;
  const hasKnownThresholds = resolved.ownThresholdsPresent || resolved.callerOverridePresent;
  const topP50Flag = readOwnFlagProp(result, 'p50HighVarianceWarning');
  const topTailFlag = readOwnFlagProp(result, 'tailHighVarianceWarning');
  const p50Inspections = [
    inspectMetricSpread(spread, thresholds.p50, topP50Flag.present),
    inspectMetricSpread(simActiveSpread, thresholds.p50, topP50Flag.present),
  ];
  const tailInspections = [
    inspectMetricSpread(tailP95, thresholds.p95, topTailFlag.present),
    inspectMetricSpread(tailP99, thresholds.p99, topTailFlag.present),
    inspectMetricSpread(simTailP95, thresholds.p95, topTailFlag.present),
    inspectMetricSpread(simTailP99, thresholds.p99, topTailFlag.present),
  ];
  const p50MetricHighVar = p50Inspections.some(
    (m) =>
      m.validSamples &&
      (m.hasNonPositive ||
        m.ratio === Number.POSITIVE_INFINITY ||
        m.derivedRatio === Number.POSITIVE_INFINITY ||
        (hasKnownThresholds && m.ratioExceeded)),
  );
  const tailMetricHighVar = tailInspections.some(
    (m) =>
      m.validSamples &&
      (m.hasNonPositive ||
        m.ratio === Number.POSITIVE_INFINITY ||
        m.derivedRatio === Number.POSITIVE_INFINITY ||
        (hasKnownThresholds && m.ratioExceeded)),
  );
  const p50MetricInvalid =
    spreadRead.invalid ||
    simActiveSpreadRead.invalid ||
    p50Inspections.some((m) => m.hasInvalidCount || m.hasInvalidRatio || m.hasInvalidSample);
  const tailMetricInvalid =
    tailSpreadRead.invalid ||
    tailP95Read.invalid ||
    tailP99Read.invalid ||
    simTailSpreadRead.invalid ||
    simTailP95Read.invalid ||
    simTailP99Read.invalid ||
    tailInspections.some((m) => m.hasInvalidCount || m.hasInvalidRatio || m.hasInvalidSample);
  const rawIssues = readOwnRecordProp(result, 'issues');
  const issuesLen = safeArrayLength(rawIssues);
  const issuesCount = issuesLen !== null ? String(issuesLen) : 'n/a';
  const spreadInspection = p50Inspections[0]!;
  const simActiveInspection = p50Inspections[1]!;
  const tailP95Inspection = tailInspections[0]!;
  const tailP99Inspection = tailInspections[1]!;
  const simTailP95Inspection = tailInspections[2]!;
  const simTailP99Inspection = tailInspections[3]!;
  const countLabel =
    spread === null
      ? 'n/a'
      : spreadInspection.hasInvalidCount
        ? spreadInspection.hasOwnCount
          ? `<invalid:${safeScalarString(spreadInspection.count)}>`
          : 'n/a'
        : safeScalarString(spreadInspection.count);
  const minLabel =
    spread !== null ? safeScalarString(spreadInspection.min ?? 'n/a') : 'n/a';
  const medianLabel =
    spread !== null ? safeScalarString(spreadInspection.median ?? 'n/a') : 'n/a';
  const maxLabel =
    spread !== null ? safeScalarString(spreadInspection.max ?? 'n/a') : 'n/a';
  const spreadPct =
    spread !== null ? formatSpreadRatioPct(spreadInspection.ratio) : 'n/a';
  const spreadFlag = spreadInspection.metricFlag;
  const simActiveFlag = simActiveInspection.metricFlag;
  const highVarLabel = resolveAggregateHighVarianceLabel(
    topP50Flag,
    [spreadFlag, simActiveFlag],
    hasOwnSimActiveSpread ? [spreadFlag, simActiveFlag] : [spreadFlag],
    p50MetricHighVar,
    p50MetricInvalid,
  );
  const tailP95Flag = tailP95Inspection.metricFlag;
  const tailP99Flag = tailP99Inspection.metricFlag;
  const simTailP95Flag = simTailP95Inspection.metricFlag;
  const simTailP99Flag = simTailP99Inspection.metricFlag;
  const tailHighVarLabel = resolveAggregateHighVarianceLabel(
    topTailFlag,
    [tailP95Flag, tailP99Flag, simTailP95Flag, simTailP99Flag],
    hasOwnSimTailSpread
      ? [tailP95Flag, tailP99Flag, simTailP95Flag, simTailP99Flag]
      : [tailP95Flag, tailP99Flag],
    tailMetricHighVar,
    tailMetricInvalid,
  );
  const simActiveNote = simActiveInspection.validSamples
    ? ` simActiveSpreadRatio=${formatSpreadRatioPct(simActiveInspection.ratio)}`
    : '';
  const tailP95Note = tailP95Inspection.validSamples
    ? ` p95SpreadRatio=${formatSpreadRatioPct(tailP95Inspection.ratio)}`
    : '';
  const tailP99Note = tailP99Inspection.validSamples
    ? ` p99SpreadRatio=${formatSpreadRatioPct(tailP99Inspection.ratio)}`
    : '';
  const simTailP95Note = simTailP95Inspection.validSamples
    ? ` simActiveP95SpreadRatio=${formatSpreadRatioPct(simTailP95Inspection.ratio)}`
    : '';
  const simTailP99Note = simTailP99Inspection.validSamples
    ? ` simActiveP99SpreadRatio=${formatSpreadRatioPct(simTailP99Inspection.ratio)}`
    : '';
  const isNonDefaultThresholds = isNonDefaultComparableSpreadThresholds(thresholds);
  const thresholdSummary = formatComparableSpreadThresholdSummary(thresholds);
  let thresholdsNote = '';
  if (resolved.ownThresholdsInvalid && resolved.callerOverrideInvalid) {
    thresholdsNote = isNonDefaultThresholds
      ? ` thresholds=${thresholdSummary} (storedThresholds=<invalid>, override=<invalid>)`
      : ' thresholds=<invalid:fallback-defaults> (override=<invalid>)';
  } else if (resolved.ownThresholdsInvalid) {
    thresholdsNote = isNonDefaultThresholds
      ? ` thresholds=${thresholdSummary} (storedThresholds=<invalid>)`
      : ' thresholds=<invalid:fallback-defaults>';
  } else if (resolved.callerOverrideInvalid) {
    thresholdsNote = isNonDefaultThresholds
      ? ` thresholds=${thresholdSummary} (override=<invalid>)`
      : ' thresholds=<invalid:fallback-defaults>';
  } else if (isNonDefaultThresholds) {
    thresholdsNote = ` thresholds=${thresholdSummary}`;
  }
  return `[MultiRunSpread] comparable=${safeScalarString(readOwnRecordProp(result, 'comparable'))} count=${countLabel} metric=combatFrameWorkMs.p50 min=${minLabel}ms median=${medianLabel}ms max=${maxLabel}ms spreadRatio=${spreadPct} highVarianceWarning=${highVarLabel} tailHighVarianceWarning=${tailHighVarLabel} issues=${issuesCount}${simActiveNote}${tailP95Note}${tailP99Note}${simTailP95Note}${simTailP99Note}${thresholdsNote}`;
}

const MAX_MISMATCH_CANONICAL_DEPTH = 6;
const MAX_MISMATCH_CANONICAL_ENTRIES = 256;
const MAX_MISMATCH_CANONICAL_NODES = 512;

function canonicalizeMismatchValue(
  value: unknown,
  depth = 0,
  seen: Set<object> = new Set(),
  budget: { nodes: number } = { nodes: 0 },
): string | null {
  budget.nodes += 1;
  if (budget.nodes > MAX_MISMATCH_CANONICAL_NODES) {
    return null;
  }
  if (value === undefined) return 'u';
  if (value === null) return 'n';
  if (typeof value === 'boolean') return value ? 'b:1' : 'b:0';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'num:NaN';
    if (Object.is(value, -0)) return 'num:-0';
    return `num:${String(value)}`;
  }
  if (typeof value === 'bigint') return `bi:${value.toString()}`;
  if (typeof value === 'string') return `s:${JSON.stringify(value)}`;
  if (typeof value === 'symbol' || typeof value === 'function') return null;
  if (typeof value === 'object') {
    if (isNodeUtilExoticObjectSafe(value)) {
      return null;
    }
    if (depth >= MAX_MISMATCH_CANONICAL_DEPTH || seen.has(value)) {
      return null;
    }
    seen.add(value);
    try {
      const isArr = safeIsArray(value);
      const proto: unknown = Object.getPrototypeOf(value);
      if (isArr) {
        if (proto !== Array.prototype) {
          return null;
        }
        const len = value.length;
        if (
          typeof len !== 'number' ||
          !Number.isInteger(len) ||
          len < 0 ||
          len > MAX_MISMATCH_CANONICAL_ENTRIES
        ) {
          return null;
        }
        if (Object.getOwnPropertySymbols(value).length > 0) {
          return null;
        }
        const ownNames = Object.getOwnPropertyNames(value);
        if (ownNames.length > MAX_MISMATCH_CANONICAL_ENTRIES + 1) {
          return null;
        }
        for (let i = 0; i < ownNames.length; i += 1) {
          const name = ownNames[i]!;
          if (name === 'length') continue;
          const idx = Number(name);
          if (!Number.isInteger(idx) || idx < 0 || idx >= len || String(idx) !== name) {
            return null;
          }
        }
        const parts: string[] = [];
        for (let i = 0; i < len; i += 1) {
          if (!Object.prototype.hasOwnProperty.call(value, i)) {
            parts.push('<hole>');
          } else {
            const elemKey = canonicalizeMismatchValue(value[i], depth + 1, seen, budget);
            if (elemKey === null) {
              return null;
            }
            parts.push(elemKey);
          }
        }
        return `[${parts.join(',')}]`;
      }
      if (proto !== Object.prototype && proto !== null) {
        return null;
      }
      if (Object.getOwnPropertySymbols(value).length > 0) {
        return null;
      }
      const keys = Object.keys(value);
      if (keys.length > MAX_MISMATCH_CANONICAL_ENTRIES) {
        return null;
      }
      if (Object.getOwnPropertyNames(value).length !== keys.length) {
        return null;
      }
      keys.sort();
      const rec = value as Record<string, unknown>;
      const parts: string[] = [];
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i]!;
        const propKey = canonicalizeMismatchValue(rec[k], depth + 1, seen, budget);
        if (propKey === null) {
          return null;
        }
        parts.push(`${JSON.stringify(k)}:${propKey}`);
      }
      return `{${parts.join(',')}}`;
    } catch {
      return null;
    } finally {
      seen.delete(value);
    }
  }
  return null;
}

/**
 * [R83-2 / R85-5 / R90-7 / R90-8 / R102-6] Finalizes `--verify-determinism` by running full
 * `validateRunReport` on both runs, independently re-running `compareDeterminism` (respecting explicit
 * own opt-in options while staying fail-closed by default), enforcing observed combat execution
 * (`combatFrames > 0 && finalTick > 0` even with `allowTimeout: true`), verifying top-level
 * `{turret, seed, mode}` parity against `run1/run2`, and enforcing any supplied `expectedOptions`
 * BEFORE reporting PASS/FAIL or writing the JSON report.
 */
export function finalizeCliDeterminismVerification(
  verification: DeterminismVerificationReport,
  options?: CliDeterminismValidationOptions,
  expectedOptions?: DeterminismExpectedOptions,
): {
  readonly report: DeterminismVerificationReport;
  readonly run1Validation: RunValidationResult;
  readonly run2Validation: RunValidationResult;
} {
  const optRec = isSafePlainRecord(options) ? options : null;
  const rawAllowTimeout = optRec !== null ? readOwnRecordProp(optRec, 'allowTimeout') : undefined;
  const rawAllowUnrec =
    optRec !== null ? readOwnRecordProp(optRec, 'allowUnrecognizedEntities') : undefined;
  const rawAllowDirty = optRec !== null ? readOwnRecordProp(optRec, 'allowDirty') : undefined;
  const rawEnforcePerfByTideSum =
    optRec !== null ? readOwnRecordProp(optRec, 'enforcePerfByTideSum') : undefined;
  const validationOptions: RunValidationOptions = {
    allowTimeout: rawAllowTimeout === true,
    allowUnrecognizedEntities: rawAllowUnrec === true,
    allowDirty: rawAllowDirty === true,
    enforcePerfByTideSum:
      typeof rawEnforcePerfByTideSum === 'boolean' ? rawEnforcePerfByTideSum : true,
  };

  if (!isSafePlainRecord(verification)) {
    const kind =
      verification === null
        ? 'null'
        : isLiveProxyObjectSafe(verification)
          ? 'proxy'
          : safeIsArray(verification)
            ? 'array'
            : typeof verification;
    const missingRun = undefined as unknown as PlaytestRunReport;
    const run1Validation = validateRunReport('Run 1', missingRun, validationOptions);
    const run2Validation = validateRunReport('Run 2', missingRun, validationOptions);
    const mismatches: DeterminismMismatch[] = [
      {
        field: 'verification',
        run1: `<invalid:${kind}>`,
        run2: null,
      },
      {
        field: 'run1.validation',
        run1: run1Validation.errors,
        run2: null,
      },
      {
        field: 'run2.validation',
        run1: null,
        run2: run2Validation.errors,
      },
    ];
    return {
      report: {
        schemaVersion: 1,
        timestampIso: new Date().toISOString(),
        verified: false,
        turret: '' as unknown as DeterminismVerificationReport['turret'],
        seed: Number.NaN,
        mode: 'normal',
        mismatches,
        run1: missingRun,
        run2: missingRun,
      },
      run1Validation,
      run2Validation,
    };
  }

  const rawRun1 = readOwnRecordProp(verification, 'run1');
  const rawRun2 = readOwnRecordProp(verification, 'run2');
  const { validation: run1Validation, sanitizedReport: sanitizedRun1 } =
    validateRunReportWithSanitized('Run 1', rawRun1 as PlaytestRunReport, validationOptions);
  const { validation: run2Validation, sanitizedReport: sanitizedRun2 } =
    validateRunReportWithSanitized('Run 2', rawRun2 as PlaytestRunReport, validationOptions);

  const combinedMismatches: DeterminismMismatch[] = [];
  const seenCanonicalKeys = new Set<string>();
  const nonCanonicalMismatches: DeterminismMismatch[] = [];
  const pushUniqueMismatch = (mismatch: DeterminismMismatch): void => {
    const k1 = canonicalizeMismatchValue(mismatch.run1);
    const k2 = k1 !== null ? canonicalizeMismatchValue(mismatch.run2) : null;
    if (k1 !== null && k2 !== null) {
      const key = JSON.stringify([mismatch.field, k1, k2]);
      if (!seenCanonicalKeys.has(key)) {
        seenCanonicalKeys.add(key);
        combinedMismatches.push(mismatch);
      }
      return;
    }
    for (let i = 0; i < nonCanonicalMismatches.length; i += 1) {
      const prev = nonCanonicalMismatches[i]!;
      if (
        prev.field === mismatch.field &&
        Object.is(prev.run1, mismatch.run1) &&
        Object.is(prev.run2, mismatch.run2)
      ) {
        return;
      }
    }
    nonCanonicalMismatches.push(mismatch);
    combinedMismatches.push(mismatch);
  };

  let rawMismatchesValid = true;
  const rawMismatches = readOwnRecordProp(verification, 'mismatches');
  const rawMismatchesInsp = inspectCliDenseArraySafe(rawMismatches, { allowNullProto: true });
  if (!rawMismatchesInsp.ok) {
    rawMismatchesValid = false;
    const kind =
      rawMismatchesInsp.reason === 'non-array'
        ? rawMismatches === null
          ? 'null'
          : typeof rawMismatches
        : rawMismatchesInsp.reason === 'too-large'
          ? `array-too-large:${rawMismatchesInsp.length}`
          : rawMismatchesInsp.reason === 'sparse'
            ? `sparse-array:${rawMismatchesInsp.ownIndexCount}/${rawMismatchesInsp.length}`
            : rawMismatchesInsp.reason;
    pushUniqueMismatch({
      field: 'verification.mismatches',
      run1: `<invalid:${kind}>`,
      run2: null,
    });
  } else {
    const rawMismatchesLen = rawMismatchesInsp.length;
    for (let i = 0; i < rawMismatchesLen; i += 1) {
      const entryProp = readOwnIndexSafe(rawMismatchesInsp.arr, i, rawMismatchesLen);
      if (entryProp.threw) {
        rawMismatchesValid = false;
        pushUniqueMismatch({
          field: `verification.mismatches[${i}]`,
          run1: '<unreadable-entry>',
          run2: null,
        });
        continue;
      }
      if (!entryProp.present) {
        rawMismatchesValid = false;
        pushUniqueMismatch({
          field: `verification.mismatches[${i}]`,
          run1: '<sparse-hole>',
          run2: null,
        });
        continue;
      }
      const entry: unknown = entryProp.value;
      if (!isSafePlainRecord(entry)) {
        rawMismatchesValid = false;
        pushUniqueMismatch({
          field: `verification.mismatches[${i}]`,
          run1: `<invalid:${safeScalarString(entry)}>`,
          run2: null,
        });
        continue;
      }
      const rawField = readOwnRecordProp(entry, 'field');
      pushUniqueMismatch({
        field:
          typeof rawField === 'string' && rawField.length > 0
            ? rawField
            : `<invalid-field:${safeScalarString(rawField)}>`,
        run1: readOwnRecordProp(entry, 'run1'),
        run2: readOwnRecordProp(entry, 'run2'),
      });
    }
  }

  const ownVerified = readOwnRecordProp(verification, 'verified');
  if (typeof ownVerified !== 'boolean') {
    pushUniqueMismatch({
      field: 'verification.verified',
      run1: `<invalid:${safeScalarString(ownVerified)}>`,
      run2: null,
    });
  }

  const ownSchemaVersion = readOwnRecordProp(verification, 'schemaVersion');
  const validSchemaVersion = ownSchemaVersion === 1;
  if (!validSchemaVersion) {
    pushUniqueMismatch({
      field: 'verification.schemaVersion',
      run1: `<invalid:${safeScalarString(ownSchemaVersion)}>`,
      run2: null,
    });
  }

  const ownTimestampIso = readOwnRecordProp(verification, 'timestampIso');
  const validTimestampIso =
    typeof ownTimestampIso === 'string' && ownTimestampIso.trim().length > 0;
  if (!validTimestampIso) {
    pushUniqueMismatch({
      field: 'verification.timestampIso',
      run1: `<invalid:${safeScalarString(ownTimestampIso)}>`,
      run2: null,
    });
  }

  const r1Rec =
    sanitizedRun1 !== null ? (sanitizedRun1 as unknown as Record<string, unknown>) : null;
  const r2Rec =
    sanitizedRun2 !== null ? (sanitizedRun2 as unknown as Record<string, unknown>) : null;
  const g1Raw = r1Rec !== null ? readOwnRecordProp(r1Rec, 'gameplay') : undefined;
  const g2Raw = r2Rec !== null ? readOwnRecordProp(r2Rec, 'gameplay') : undefined;
  const e1Raw = r1Rec !== null ? readOwnRecordProp(r1Rec, 'environment') : undefined;
  const e2Raw = r2Rec !== null ? readOwnRecordProp(r2Rec, 'environment') : undefined;
  const g1Rec = isSafePlainRecord(g1Raw) ? g1Raw : null;
  const g2Rec = isSafePlainRecord(g2Raw) ? g2Raw : null;
  const e1Rec = isSafePlainRecord(e1Raw) ? e1Raw : null;
  const e2Rec = isSafePlainRecord(e2Raw) ? e2Raw : null;

  const ownTurret = readOwnRecordProp(verification, 'turret');
  const validTurret = isSupportedPlaytestTurret(ownTurret);
  if (!validTurret) {
    pushUniqueMismatch({
      field: 'verification.turret',
      run1: `<invalid:${safeScalarString(ownTurret)}>`,
      run2: null,
    });
  } else if (g1Rec !== null || g2Rec !== null) {
    const r1Turret = g1Rec !== null ? readOwnRecordProp(g1Rec, 'turretId') : undefined;
    const r2Turret = g2Rec !== null ? readOwnRecordProp(g2Rec, 'turretId') : undefined;
    const r1TurretMatch = g1Rec !== null && r1Turret === ownTurret;
    const r2TurretMatch = g2Rec !== null && r2Turret === ownTurret;
    if (!r1TurretMatch || !r2TurretMatch) {
      pushUniqueMismatch({
        field: 'verification.turret',
        run1: r1TurretMatch
          ? r1Turret
          : `<expected-${safeScalarString(ownTurret)}:${safeScalarString(r1Turret)}>`,
        run2: r2TurretMatch
          ? r2Turret
          : `<expected-${safeScalarString(ownTurret)}:${safeScalarString(r2Turret)}>`,
      });
    }
  }

  const ownSeed = readOwnRecordProp(verification, 'seed');
  const validSeed = isUint32Seed(ownSeed);
  if (!validSeed) {
    pushUniqueMismatch({
      field: 'verification.seed',
      run1: `<invalid:${safeScalarString(ownSeed)}>`,
      run2: null,
    });
  } else if (g1Rec !== null || g2Rec !== null) {
    const r1ReqSeed = g1Rec !== null ? readOwnRecordProp(g1Rec, 'requestedSeed') : undefined;
    const r1Seed = g1Rec !== null ? readOwnRecordProp(g1Rec, 'seed') : undefined;
    const r2ReqSeed = g2Rec !== null ? readOwnRecordProp(g2Rec, 'requestedSeed') : undefined;
    const r2Seed = g2Rec !== null ? readOwnRecordProp(g2Rec, 'seed') : undefined;
    const r1SeedMatch = g1Rec !== null && r1ReqSeed === ownSeed && r1Seed === ownSeed;
    const r2SeedMatch = g2Rec !== null && r2ReqSeed === ownSeed && r2Seed === ownSeed;
    if (!r1SeedMatch || !r2SeedMatch) {
      pushUniqueMismatch({
        field: 'verification.seed',
        run1: r1SeedMatch
          ? r1Seed
          : `<expected-${safeScalarString(ownSeed)}:requested=${safeScalarString(r1ReqSeed)},reported=${safeScalarString(r1Seed)}>`,
        run2: r2SeedMatch
          ? r2Seed
          : `<expected-${safeScalarString(ownSeed)}:requested=${safeScalarString(r2ReqSeed)},reported=${safeScalarString(r2Seed)}>`,
      });
    }
  }

  const ownMode = readOwnRecordProp(verification, 'mode');
  const validMode = ownMode === 'normal' || ownMode === 'stress';
  if (!validMode) {
    pushUniqueMismatch({
      field: 'verification.mode',
      run1: `<invalid:${safeScalarString(ownMode)}>`,
      run2: null,
    });
  } else if (r1Rec !== null || r2Rec !== null) {
    const r1Mode = r1Rec !== null ? readOwnRecordProp(r1Rec, 'mode') : undefined;
    const r2Mode = r2Rec !== null ? readOwnRecordProp(r2Rec, 'mode') : undefined;
    const r1ModeMatch = r1Rec !== null && r1Mode === ownMode;
    const r2ModeMatch = r2Rec !== null && r2Mode === ownMode;
    if (!r1ModeMatch || !r2ModeMatch) {
      pushUniqueMismatch({
        field: 'verification.mode',
        run1: r1ModeMatch
          ? r1Mode
          : `<expected-${safeScalarString(ownMode)}:${safeScalarString(r1Mode)}>`,
        run2: r2ModeMatch
          ? r2Mode
          : `<expected-${safeScalarString(ownMode)}:${safeScalarString(r2Mode)}>`,
      });
    }
  }

  // [R90-7 / R115-2 R3] Independently re-run compareDeterminism on sanitized runs whenever both
  // runs passed structural section validation, so hostile Proxy/huge arrays and one-shot switching
  // getters never reach compareDeterminism while tampered payloads cannot hide divergence.
  if (
    sanitizedRun1 !== null &&
    sanitizedRun2 !== null &&
    g1Rec !== null &&
    g2Rec !== null &&
    e1Rec !== null &&
    e2Rec !== null
  ) {
    try {
      const recomputedMismatches = compareDeterminism(sanitizedRun1, sanitizedRun2, {
        allowDirty: validationOptions.allowDirty === true,
        allowUnrecognizedEntities: validationOptions.allowUnrecognizedEntities === true,
      });
      for (let i = 0; i < recomputedMismatches.length; i += 1) {
        pushUniqueMismatch(recomputedMismatches[i]!);
      }
    } catch {
      pushUniqueMismatch({
        field: 'determinism.compare',
        run1: '<thrown>',
        run2: '<thrown>',
      });
    }
  }

  // [R102-6] Determinism verification MUST NEVER certify verified=true without observed combat execution
  // (combatFrames > 0 && finalTick > 0, plus combatFrameWorkMs.count > 0) even when allowTimeout === true.
  const appendUncoveredProvenanceIssues = (
    field: 'run1.provenance' | 'run2.provenance',
    side: 'run1' | 'run2',
    issues: readonly string[],
  ): void => {
    if (issues.length === 0) {
      return;
    }
    const existingMessages = new Set<string>();
    for (let i = 0; i < combinedMismatches.length; i += 1) {
      const entry = combinedMismatches[i]!;
      if (entry.field !== field) {
        continue;
      }
      const list = side === 'run1' ? entry.run1 : entry.run2;
      const listInsp = inspectCliDenseArraySafe(list, { allowNullProto: true });
      if (listInsp.ok) {
        for (let j = 0; j < listInsp.length; j += 1) {
          const itemProp = readOwnIndexSafe(listInsp.arr, j, listInsp.length);
          if (itemProp.present && !itemProp.threw && typeof itemProp.value === 'string') {
            existingMessages.add(itemProp.value);
          }
        }
      }
    }
    const uncovered: string[] = [];
    for (let i = 0; i < issues.length; i += 1) {
      const msg = issues[i]!;
      if (!existingMessages.has(msg)) {
        uncovered.push(msg);
      }
    }
    if (uncovered.length > 0) {
      pushUniqueMismatch(
        side === 'run1'
          ? { field, run1: uncovered, run2: null }
          : { field, run1: null, run2: uncovered },
      );
    }
  };
  if (sanitizedRun1 !== null) {
    let run1ObservedIssues: readonly string[];
    try {
      run1ObservedIssues = validateDeterminismObservedCombatExecution(sanitizedRun1, 'run1');
    } catch {
      run1ObservedIssues = ['run1: unreadable/corrupted report field during observed combat check'];
    }
    appendUncoveredProvenanceIssues('run1.provenance', 'run1', run1ObservedIssues);
  }
  if (sanitizedRun2 !== null) {
    let run2ObservedIssues: readonly string[];
    try {
      run2ObservedIssues = validateDeterminismObservedCombatExecution(sanitizedRun2, 'run2');
    } catch {
      run2ObservedIssues = ['run2: unreadable/corrupted report field during observed combat check'];
    }
    appendUncoveredProvenanceIssues('run2.provenance', 'run2', run2ObservedIssues);
  }

  // [R102-6] Enforce optional caller-supplied expected run options (via 3rd arg and/or own options.expectedOptions)
  const enforceExpectedOptionsSource = (sourceField: string, rawExpected: unknown): void => {
    if (!isSafePlainRecord(rawExpected)) {
      const kind =
        rawExpected === null
          ? 'null'
          : isLiveProxyObjectSafe(rawExpected)
            ? 'proxy'
            : safeIsArray(rawExpected)
              ? 'array'
              : typeof rawExpected;
      pushUniqueMismatch({
        field: sourceField,
        run1: `<invalid:${kind}>`,
        run2: null,
      });
      return;
    }
    try {
      const missingRunSentinel = undefined as unknown as PlaytestRunReport;
      const optionMismatches = collectDeterminismExpectedOptionMismatches(
        rawExpected,
        sanitizedRun1 ?? missingRunSentinel,
        sanitizedRun2 ?? missingRunSentinel,
        { requireCoreOptions: false },
      );
      for (let i = 0; i < optionMismatches.length; i += 1) {
        pushUniqueMismatch(optionMismatches[i]!);
      }
    } catch {
      pushUniqueMismatch({
        field: sourceField,
        run1: '<invalid:<thrown>>',
        run2: null,
      });
    }
  };
  if (expectedOptions !== undefined) {
    enforceExpectedOptionsSource('options', expectedOptions);
  }
  const ownExpectedProp = readOwnPropSafe(optRec, 'expectedOptions');
  if (ownExpectedProp.threw) {
    pushUniqueMismatch({
      field: 'options.expectedOptions',
      run1: '<invalid:<thrown>>',
      run2: null,
    });
  } else if (ownExpectedProp.present && ownExpectedProp.value !== undefined) {
    enforceExpectedOptionsSource('options.expectedOptions', ownExpectedProp.value);
  }

  if (!run1Validation.ok) {
    pushUniqueMismatch({
      field: 'run1.validation',
      run1: run1Validation.errors,
      run2: null,
    });
  }
  if (!run2Validation.ok) {
    pushUniqueMismatch({
      field: 'run2.validation',
      run1: null,
      run2: run2Validation.errors,
    });
  }

  if (ownVerified === false && combinedMismatches.length === 0) {
    pushUniqueMismatch({
      field: 'verification.verified',
      run1: false,
      run2: '<input-verified-false-without-mismatches>',
    });
  }

  const verified =
    ownVerified === true &&
    validSchemaVersion &&
    validTimestampIso &&
    validTurret &&
    validSeed &&
    validMode &&
    rawMismatchesValid &&
    combinedMismatches.length === 0 &&
    run1Validation.ok &&
    run2Validation.ok;

  return {
    report: {
      schemaVersion: 1,
      timestampIso: validTimestampIso ? ownTimestampIso : new Date().toISOString(),
      verified,
      turret: (validTurret ? ownTurret : '') as TurretId,
      seed: validSeed ? ownSeed : Number.NaN,
      mode: validMode ? ownMode : 'normal',
      mismatches: combinedMismatches,
      run1: rawRun1 as PlaytestRunReport,
      run2: rawRun2 as PlaytestRunReport,
    },
    run1Validation,
    run2Validation,
  };
}

/**
 * [R98-3] Builds the option object forwarded from CLI `--verify-determinism` to
 * `runDeterminismVerification`, propagating explicit own `allowTimeout: true` as
 * `allowNormalTimeout: true` while keeping normal-mode timeouts fail-closed by default.
 */
export function buildCliDeterminismRunOptions(
  args: Pick<ParsedCliArgs, 'allowTimeout'>,
  runOptions: Partial<PlaytestRunOptions>,
): Partial<PlaytestRunOptions> & { readonly allowNormalTimeout: boolean } {
  const argsRec = isPlainRecord(args) ? args : null;
  const allowTimeout =
    argsRec !== null && readOwnRecordProp(argsRec, 'allowTimeout') === true;
  return {
    ...runOptions,
    allowNormalTimeout: allowTimeout,
  };
}

/**
 * [R102-6] Computes the full effective expected option set from CLI `runOptions` for
 * `finalizeCliDeterminismVerification`, matching the exact normalized configuration
 * executed by `runDeterminismVerification`.
 */
export function buildCliDeterminismExpectedOptions(
  runOptions: Partial<PlaytestRunOptions>,
): DeterminismExpectedOptions {
  const safeRunOptions: Partial<PlaytestRunOptions> = isPlainRecord(runOptions)
    ? (Object.assign(Object.create(null) as Record<string, unknown>, runOptions) as Partial<PlaytestRunOptions>)
    : (Object.create(null) as Partial<PlaytestRunOptions>);
  return resolveEffectiveDeterminismExpectedOptions(normalizeRunOptions(safeRunOptions));
}

function writeJsonReport(outPath: string, data: PlaytestRunReport | DeterminismVerificationReport): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  if (args.comparePair !== undefined) {
    const dumbReport = JSON.parse(
      readFileSync(resolve(args.comparePair.dumbPath), 'utf8'),
    ) as PlaytestRunReport;
    const tacticalReport = JSON.parse(
      readFileSync(resolve(args.comparePair.tacticalPath), 'utf8'),
    ) as PlaytestRunReport;
    const pairEval = evaluatePolicyPairGate(dumbReport, tacticalReport);
    console.log(formatPolicyPairSummary(tacticalReport, pairEval));
    for (let i = 0; i < pairEval.alarms.length; i += 1) {
      console.error(`  ${pairEval.alarms[i]!.message}`);
    }
    if (!pairEval.passed) {
      process.exitCode = 1;
    }
    return;
  }

  if (args.checkSpread !== undefined) {
    const reports: PlaytestRunReport[] = args.checkSpread.map(
      (filePath) => JSON.parse(readFileSync(resolve(filePath), 'utf8')) as PlaytestRunReport,
    );
    const result = evaluateComparableMultiRunSpread(reports);
    console.log(formatComparableMultiRunSpreadSummary(result));
    if (result.comparable !== true) {
      const issuesLen = safeArrayLength(result.issues);
      const issues = safeIsArray(result.issues) && issuesLen !== null ? result.issues : [];
      const safeIssuesLen = issuesLen ?? 0;
      for (let i = 0; i < safeIssuesLen; i += 1) {
        console.error(`  [INCOMPARABLE] ${issues[i]!}`);
      }
      process.exitCode = 1;
      return;
    }
    const highVarianceWarningLine = formatComparableHighVarianceWarning(result);
    if (highVarianceWarningLine !== null) {
      console.warn(highVarianceWarningLine);
    }
    return;
  }

  const runOptions: Partial<PlaytestRunOptions> = {
    turret: args.turret,
    seed: args.seed,
    mode: args.mode,
    policy: args.policy,
    ...(args.noHitstop !== undefined ? { noHitstop: args.noHitstop } : {}),
    ...(args.unlockAllCards ? { unlockAllCards: true } : {}),
    ...(args.startTide !== undefined ? { startTide: args.startTide } : {}),
    ticksPerFrame: args.ticksPerFrame,
    viewportWidth: args.viewportWidth,
    viewportHeight: args.viewportHeight,
    dpr: args.dpr,
    mobile: args.mobile,
    port: args.port,
    tmpRoot: args.tmpRoot,
    ...(args.maxFrames !== undefined ? { maxFrames: args.maxFrames } : {}),
    ...(args.warmupFrames !== undefined ? { warmupFrames: args.warmupFrames } : {}),
    ...(args.pace !== undefined ? { pace: args.pace } : {}),
    ...(args.screenshotDir !== undefined ? { screenshotDir: args.screenshotDir } : {}),
    ...(args.chromePath !== undefined ? { chromePath: args.chromePath } : {}),
  };

  if (args.verifyDeterminism) {
    const determinismRunOptions = buildCliDeterminismRunOptions(args, runOptions);
    const expectedDeterminismOptions = buildCliDeterminismExpectedOptions(runOptions);
    const rawVerification = await runDeterminismVerification(determinismRunOptions);
    const {
      report: verification,
      run1Validation: v1,
      run2Validation: v2,
    } = finalizeCliDeterminismVerification(
      rawVerification,
      {
        allowTimeout: args.allowTimeout,
        enforcePerfByTideSum: true,
      },
      expectedDeterminismOptions,
    );
    console.log(formatRunSummary('Run 1', verification.run1));
    console.log(formatRunSummary('Run 2', verification.run2));
    if (verification.verified) {
      console.log('[Determinism] PASS — 100% identical gameplay metrics across both isolated runs.');
    } else {
      console.error(`[Determinism] FAIL — ${verification.mismatches.length} mismatch(es):`);
      for (let i = 0; i < verification.mismatches.length; i += 1) {
        const m = verification.mismatches[i]!;
        console.error(`  - ${m.field}: run1=${JSON.stringify(m.run1)} vs run2=${JSON.stringify(m.run2)}`);
      }
      process.exitCode = 1;
    }
    if (args.outPath !== undefined) {
      writeJsonReport(args.outPath, verification);
      console.log(`[Report] Written to ${args.outPath}`);
    }

    for (let i = 0; i < v1.errors.length; i += 1) {
      console.error(v1.errors[i]);
    }
    for (let i = 0; i < v2.errors.length; i += 1) {
      console.error(v2.errors[i]);
    }
    printConsoleErrors('Run 1', verification.run1);
    printConsoleErrors('Run 2', verification.run2);
    if (!v1.ok || !v2.ok) {
      process.exitCode = 1;
    }
    return;
  }

  const report = await runPlaytest(runOptions);
  console.log(formatRunSummary('Playtest', report));
  if (args.outPath !== undefined) {
    writeJsonReport(args.outPath, report);
    console.log(`[Report] Written to ${args.outPath}`);
  }

  const validation = validateRunReport('Playtest', report, {
    allowTimeout: args.allowTimeout,
    enforcePerfByTideSum: true,
  });
  for (let i = 0; i < validation.errors.length; i += 1) {
    console.error(validation.errors[i]);
  }
  printConsoleErrors('Playtest', report);
  if (!validation.ok) {
    process.exitCode = 1;
  }
}

function isExecutedDirectly(metaUrl: string): boolean {
  const entryArg = process.argv[1];
  if (entryArg === undefined) {
    return false;
  }
  const modulePath = resolve(fileURLToPath(metaUrl));
  const invokedPath = resolve(entryArg);
  if (process.platform === 'win32') {
    return modulePath.toLowerCase() === invokedPath.toLowerCase();
  }
  return modulePath === invokedPath;
}

if (isExecutedDirectly(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exitCode = 1;
  });
}
