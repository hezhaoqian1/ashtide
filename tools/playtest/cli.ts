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
  formatInvalidEntityIdListReason,
  isUint32Seed,
  isValidTimerResolutionMs,
  readOwnExactNonBlankString,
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
export function validateRunReport(
  label: string,
  report: PlaytestRunReport,
  options?: RunValidationOptions,
): RunValidationResult {
  const safeLabel = safeScalarString(label);
  if (!isPlainRecord(report)) {
    const kind = report === null ? 'null' : safeIsArray(report) ? 'array' : typeof report;
    return {
      ok: false,
      errors: [`[${safeLabel}] Invalid report object (got ${kind})`],
    };
  }
  const optRec = isPlainRecord(options) ? options : null;
  const allowTimeout = optRec !== null && readOwnRecordProp(optRec, 'allowTimeout') === true;
  const allowDirty = optRec !== null && readOwnRecordProp(optRec, 'allowDirty') === true;
  const allowUnrecognizedEntities =
    optRec !== null && readOwnRecordProp(optRec, 'allowUnrecognizedEntities') === true;
  const rawEnforcePerfByTideSum =
    optRec !== null ? readOwnRecordProp(optRec, 'enforcePerfByTideSum') : undefined;
  const enforcePerfByTideSum =
    typeof rawEnforcePerfByTideSum === 'boolean' ? rawEnforcePerfByTideSum : true;
  const missingSections: string[] = [];
  if (!isPlainRecord(readOwnRecordProp(report, 'gameplay'))) {
    missingSections.push('gameplay');
  }
  if (!isPlainRecord(readOwnRecordProp(report, 'performance'))) {
    missingSections.push('performance');
  }
  if (!isPlainRecord(readOwnRecordProp(report, 'environment'))) {
    missingSections.push('environment');
  }
  if (missingSections.length > 0) {
    return {
      ok: false,
      errors: [
        `[${safeLabel}] Invalid report object (missing/malformed ${missingSections.join(', ')})`,
      ],
    };
  }

  const reportRecord = report as unknown as Record<string, unknown>;
  const gRecord = readOwnRecordProp(reportRecord, 'gameplay') as Record<string, unknown>;
  const envRecord = readOwnRecordProp(reportRecord, 'environment') as Record<string, unknown>;
  const errors: string[] = [];
  const pushUniqueError = (msg: string): void => {
    if (!errors.includes(msg)) {
      errors.push(msg);
    }
  };

  // [R63-7] Own-property reads for all top-level and gameplay scalars to block Object.prototype pollution bypasses
  const ownMetaLoadStatus = readOwnRecordProp(gRecord, 'metaLoadStatus');
  if (ownMetaLoadStatus !== 'ok') {
    errors.push(
      `[${safeLabel}] Meta save load status mismatch: expected "ok", got "${safeScalarString(ownMetaLoadStatus)}"`,
    );
  }
  const ownMode = readOwnRecordProp(reportRecord, 'mode');
  const ownTurretId = readOwnExactNonBlankString(gRecord, 'turretId');
  const ownSelectedTurret = readOwnExactNonBlankString(gRecord, 'selectedTurretConfirmed');
  if (
    ownMode === 'normal' &&
    (ownTurretId === null || ownSelectedTurret === null || ownSelectedTurret !== ownTurretId)
  ) {
    const rawTurret = readOwnRecordProp(gRecord, 'turretId');
    const rawSelected = readOwnRecordProp(gRecord, 'selectedTurretConfirmed');
    errors.push(
      `[${safeLabel}] Selected turret mismatch: requested "${safeScalarString(rawTurret)}", confirmed "${safeScalarString(rawSelected)}"`,
    );
  }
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
    validateCoreSingleRunProvenance(report, safeLabel, {
      allowNormalTimeout: allowTimeout,
      verboseTimeoutMessage: true,
      allowDirty,
      enforcePerfByTideSum,
    }),
  );
  collectSafeDelegatedIssues('validateOutcomeHpBounds', () =>
    validateOutcomeHpBounds(report, safeLabel, {
      enforceDefeatZeroHp: true,
    }),
  );
  collectSafeDelegatedIssues('validateSimActiveCombatFrameWorkMs', () =>
    validateSimActiveCombatFrameWorkMs(report, safeLabel),
  );
  collectSafeDelegatedIssues('validateThrottleAndRedlineConsistency', () =>
    validateThrottleAndRedlineConsistency(report, safeLabel),
  );
  const ownUnrecognizedAshlings = readOwnRecordProp(gRecord, 'unrecognizedAshlingKinds');
  const badAshlingReason = safeFormatInvalidEntityIdListReason(ownUnrecognizedAshlings);
  if (badAshlingReason !== null) {
    errors.push(`[${safeLabel}] Invalid gameplay.unrecognizedAshlingKinds: ${badAshlingReason}`);
  } else if (
    safeIsArray(ownUnrecognizedAshlings) &&
    (safeArrayLength(ownUnrecognizedAshlings) ?? 0) > 0 &&
    !allowUnrecognizedEntities
  ) {
    errors.push(
      `[${safeLabel}] Unrecognized ashling kind(s): [${Array.prototype.join.call(ownUnrecognizedAshlings, ', ')}] (update bot-policy catalog or pass allowUnrecognizedEntities: true)`,
    );
  }
  const ownUnrecognizedCards = readOwnRecordProp(gRecord, 'unrecognizedOfferedCardIds');
  const badCardReason = safeFormatInvalidEntityIdListReason(ownUnrecognizedCards);
  if (badCardReason !== null) {
    errors.push(`[${safeLabel}] Invalid gameplay.unrecognizedOfferedCardIds: ${badCardReason}`);
  } else if (
    safeIsArray(ownUnrecognizedCards) &&
    (safeArrayLength(ownUnrecognizedCards) ?? 0) > 0 &&
    !allowUnrecognizedEntities
  ) {
    errors.push(
      `[${safeLabel}] Unrecognized offered card/tuning ID(s): [${Array.prototype.join.call(ownUnrecognizedCards, ', ')}] (update bot-policy catalog or pass allowUnrecognizedEntities: true)`,
    );
  }
  const ownCrossOriginIsolated = readOwnRecordProp(envRecord, 'crossOriginIsolated');
  const ownTimerResolutionMs = readOwnRecordProp(envRecord, 'timerResolutionMs');
  if (!isValidTimerResolutionMs(ownCrossOriginIsolated, ownTimerResolutionMs)) {
    errors.push(
      `[${safeLabel}] Invalid environment.timerResolutionMs=${safeScalarString(ownTimerResolutionMs)} for crossOriginIsolated=${safeScalarString(ownCrossOriginIsolated)}`,
    );
  }
  const ownRequestedSeed = readOwnRecordProp(gRecord, 'requestedSeed');
  const ownSeed = readOwnRecordProp(gRecord, 'seed');
  if (
    !isUint32Seed(ownRequestedSeed) ||
    !isUint32Seed(ownSeed) ||
    ownSeed !== ownRequestedSeed
  ) {
    errors.push(
      `[${safeLabel}] Seed mismatch: requested ${safeScalarString(ownRequestedSeed)}, reported ${safeScalarString(ownSeed)} (must be uint32 integer in [0, 4294967295])`,
    );
  }
  const ownRequestedStartTideProp = readOwnPropSafe(gRecord, 'requestedStartTide');
  const ownStartTideProp = readOwnPropSafe(gRecord, 'startTide');
  const hasOwnRequestedStartTide =
    ownRequestedStartTideProp.present && !ownRequestedStartTideProp.threw;
  const hasOwnStartTide = ownStartTideProp.present && !ownStartTideProp.threw;
  const ownRequestedStartTide = hasOwnRequestedStartTide
    ? ownRequestedStartTideProp.value
    : undefined;
  const ownStartTide = hasOwnStartTide ? ownStartTideProp.value : undefined;
  if (
    !hasOwnRequestedStartTide ||
    !hasOwnStartTide ||
    (ownRequestedStartTide ?? null) !== (ownStartTide ?? null)
  ) {
    errors.push(
      `[${safeLabel}] Start tide mismatch: requested ${safeScalarString(ownRequestedStartTide)}, reported ${safeScalarString(ownStartTide)}`,
    );
  }
  const ownConsoleErrors = readOwnRecordProp(reportRecord, 'consoleErrors');
  const ownConsoleErrorsLen = safeArrayLength(ownConsoleErrors);
  const consoleErrorsIsArray = safeIsArray(ownConsoleErrors) && ownConsoleErrorsLen !== null;
  if (!consoleErrorsIsArray) {
    const kind =
      ownConsoleErrors === null
        ? 'null'
        : safeIsArray(ownConsoleErrors)
          ? 'array'
          : typeof ownConsoleErrors;
    errors.push(`[${safeLabel}] Invalid consoleErrors: expected array (got ${kind})`);
  } else {
    for (let i = 0; i < ownConsoleErrorsLen; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(ownConsoleErrors, i)) {
        errors.push(`[${safeLabel}] Invalid consoleErrors[${i}]: sparse hole`);
        continue;
      }
      const entry: unknown = ownConsoleErrors[i];
      if (!isPlainRecord(entry)) {
        const kind = entry === null ? 'null' : safeIsArray(entry) ? 'array' : typeof entry;
        errors.push(`[${safeLabel}] Invalid consoleErrors[${i}]: expected object (got ${kind})`);
        continue;
      }
      if (
        typeof readOwnRecordProp(entry, 'source') !== 'string' ||
        typeof readOwnRecordProp(entry, 'text') !== 'string'
      ) {
        errors.push(
          `[${safeLabel}] Invalid consoleErrors[${i}]: expected string source and text fields`,
        );
      }
    }
  }
  const consoleErrorsLen = consoleErrorsIsArray ? ownConsoleErrorsLen : 0;
  const ownConsoleErrorCount = readOwnRecordProp(gRecord, 'consoleErrorCount');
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
    ok: errors.length === 0,
    errors,
  };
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

function safeFormatInvalidEntityIdListReason(value: unknown): string | null {
  if (!safeIsArray(value)) {
    const kind = value === null ? 'null' : typeof value;
    return `expected array of non-empty strings (got ${kind})`;
  }
  if (safeArrayLength(value) === null) {
    return 'expected array of non-empty strings (got invalid-array)';
  }
  try {
    return formatInvalidEntityIdListReason(value);
  } catch {
    return 'expected array of non-empty strings (got <thrown>)';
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

function hasAnyDifficultyGateTide1To10Entry(timeline: readonly unknown[]): boolean {
  const len = safeArrayLength(timeline);
  if (len === null) {
    return false;
  }
  for (let i = 0; i < len; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(timeline, i)) {
      continue;
    }
    const entry: unknown = timeline[i];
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

function isValidMissingTimelineDifficultyGateNull(
  report: Record<string, unknown>,
  gate: Record<string, unknown>,
  alarms: readonly unknown[],
): boolean {
  if (readOwnRecordProp(report, 'mode') !== 'normal') {
    return false;
  }
  if (readOwnRecordProp(gate, 'evaluated') !== true) {
    return false;
  }
  if (
    !Object.prototype.hasOwnProperty.call(gate, 'hpLostThroughTide10') ||
    gate['hpLostThroughTide10'] !== null
  ) {
    return false;
  }
  if (
    Object.prototype.hasOwnProperty.call(gate, 'hpLostThroughTide9') &&
    gate['hpLostThroughTide9'] !== null
  ) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(gate, 'hpByTide')) {
    const ownHpByTide = gate['hpByTide'];
    if (!isStrictPlainRecord(ownHpByTide)) {
      return false;
    }
    for (let t = 1; t <= 10; t += 1) {
      if (Object.prototype.hasOwnProperty.call(ownHpByTide, String(t))) {
        return false;
      }
    }
  }
  const ownGameplay = readOwnRecordProp(report, 'gameplay');
  if (!isPlainRecord(ownGameplay)) {
    return false;
  }
  const ownPolicy = readOwnRecordProp(ownGameplay, 'policy');
  if (ownPolicy !== 'dumb' && ownPolicy !== 'tactical') {
    return false;
  }
  const isJumpStart = (value: unknown): boolean =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 2 && value <= 20;
  if (
    isJumpStart(readOwnRecordProp(ownGameplay, 'startTide')) ||
    isJumpStart(readOwnRecordProp(ownGameplay, 'requestedStartTide'))
  ) {
    return false;
  }
  const ownWarmupFrames = readOwnRecordProp(ownGameplay, 'warmupFrames');
  if (ownWarmupFrames !== 0) {
    return false;
  }
  const ownFinalTide = readOwnRecordProp(ownGameplay, 'finalTide');
  if (
    typeof ownFinalTide !== 'number' ||
    !Number.isSafeInteger(ownFinalTide) ||
    ownFinalTide < 1
  ) {
    return false;
  }
  const ownOutcome = readOwnRecordProp(ownGameplay, 'outcome');
  if (ownOutcome !== 'victory' && ownOutcome !== 'defeat' && ownOutcome !== 'timeout') {
    return false;
  }
  const ownTimeline = readOwnRecordProp(ownGameplay, 'tideTimeline');
  const ownTimelineLen = safeArrayLength(ownTimeline);
  if (
    !safeIsArray(ownTimeline) ||
    ownTimelineLen === null ||
    hasAnyDifficultyGateTide1To10Entry(ownTimeline)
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
  if (readOwnRecordProp(gate, 'passed') !== expectedPassed) {
    return false;
  }
  const alarmsLen = safeArrayLength(alarms);
  if (alarmsLen === null || alarmsLen !== expectedCodes.length) {
    return false;
  }
  for (let i = 0; i < expectedCodes.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(alarms, i)) {
      return false;
    }
    const alarm: unknown = alarms[i];
    if (!isStrictPlainRecord(alarm)) {
      return false;
    }
    const code = readOwnRecordProp(alarm, 'code');
    const notify = readOwnRecordProp(alarm, 'notify');
    const msg = readOwnRecordProp(alarm, 'message');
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

function printConsoleErrors(label: string, report: PlaytestRunReport): void {
  const safeLabel = safeScalarString(label);
  if (!isPlainRecord(report)) {
    return;
  }
  const rawConsoleErrors = readOwnRecordProp(report, 'consoleErrors');
  const errLenRaw = safeArrayLength(rawConsoleErrors);
  const errorsArr = safeIsArray(rawConsoleErrors) && errLenRaw !== null ? rawConsoleErrors : null;
  const errLen = errLenRaw ?? 0;
  const rawGameplay = readOwnRecordProp(report, 'gameplay');
  const rawCount = isPlainRecord(rawGameplay)
    ? readOwnRecordProp(rawGameplay, 'consoleErrorCount')
    : undefined;
  const validCount = typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0;
  if (errorsArr !== null && errLen === 0 && rawCount === 0) {
    return;
  }
  const countLabel = validCount ? String(Math.max(rawCount, errLen)) : safeScalarString(rawCount);
  if (errorsArr === null) {
    const kind =
      rawConsoleErrors === null
        ? 'null'
        : safeIsArray(rawConsoleErrors)
          ? 'array'
          : typeof rawConsoleErrors;
    console.error(
      `[${safeLabel}] [Console Errors] ${countLabel} error(s) captured (invalid consoleErrors: ${kind})`,
    );
    return;
  }
  console.error(`[${safeLabel}] [Console Errors] ${countLabel} error(s) captured:`);
  for (let i = 0; i < errLen; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(errorsArr, i)) {
      console.error(`  - [${safeLabel}] <invalid: sparse hole at index ${i}>`);
      continue;
    }
    const err: unknown = errorsArr[i];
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
  rawCount: number,
  combatFrames: number,
  storedRatio: number,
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
  const g = isPlainRecord(rawGameplay)
    ? (rawGameplay as unknown as PlaytestRunReport['gameplay'])
    : null;
  const rawPerformance = readOwnRecordProp(reportRecord, 'performance');
  const p = isPlainRecord(rawPerformance)
    ? (rawPerformance as unknown as PlaytestRunReport['performance'])
    : null;
  const rawEnvironment = readOwnRecordProp(reportRecord, 'environment');
  const env = isPlainRecord(rawEnvironment)
    ? (rawEnvironment as unknown as PlaytestRunReport['environment'])
    : null;
  if (g === null) {
    const missing: string[] = ['gameplay'];
    if (p === null) missing.push('performance');
    if (env === null) missing.push('environment');
    return `[${safeLabel}] <invalid report: missing/malformed ${missing.join(', ')}>`;
  }
  let peaks: string;
  if (isPlainRecord(g.peakConcurrentByTide)) {
    try {
      peaks =
        Object.entries(g.peakConcurrentByTide)
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .map(([tide, count]) => `T${tide}:${safeScalarString(count)}`)
          .join(', ') || 'none';
    } catch {
      peaks = '<invalid>';
    }
  } else {
    peaks = '<invalid>';
  }
  const pauseNote =
    typeof p?.screenshotPauseMs === 'number' &&
    Number.isFinite(p.screenshotPauseMs) &&
    p.screenshotPauseMs > 0
      ? ` (shotPause=${p.screenshotPauseMs}ms)`
      : '';
  const warmupNote =
    typeof p?.warmupFrames === 'number' && Number.isFinite(p.warmupFrames) && p.warmupFrames > 0
      ? ` warmup=${p.warmupFrames}`
      : '';

  let hpCurve: string;
  const tideTimelineLen = safeArrayLength(g.tideTimeline);
  if (!safeIsArray(g.tideTimeline) || tideTimelineLen === null) {
    hpCurve = '<invalid>';
  } else if (tideTimelineLen === 0) {
    hpCurve = 'none';
  } else {
    const timelineParts: string[] = [];
    for (let i = 0; i < tideTimelineLen; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(g.tideTimeline, i)) {
        timelineParts.push('<invalid>');
        continue;
      }
      const entry: unknown = g.tideTimeline[i];
      if (!isPlainRecord(entry)) {
        timelineParts.push('<invalid>');
        continue;
      }
      const hpEnd = readOwnRecordProp(entry, 'hpEnd');
      const hpEndLabel = hpEnd === null || hpEnd === undefined ? 'n/a' : safeScalarString(hpEnd);
      timelineParts.push(
        `T${safeScalarString(readOwnRecordProp(entry, 'tide'))}:${hpEndLabel}(-${safeScalarString(readOwnRecordProp(entry, 'hpLost'))})`,
      );
    }
    hpCurve = timelineParts.join(', ');
  }

  let diffGateLines: string[];
  const rawDiffGate = readOwnRecordProp(
    report as unknown as Record<string, unknown>,
    'difficultyGate',
  );
  const rawDiffAlarms = isPlainRecord(rawDiffGate)
    ? readOwnRecordProp(rawDiffGate, 'alarms')
    : undefined;
  const rawDiffAlarmsLen = safeArrayLength(rawDiffAlarms);
  if (!isPlainRecord(rawDiffGate) || !safeIsArray(rawDiffAlarms) || rawDiffAlarmsLen === null) {
    diffGateLines = ['  difficultyGate: <invalid>'];
  } else {
    const evaluated = readOwnRecordProp(rawDiffGate, 'evaluated');
    const passed = readOwnRecordProp(rawDiffGate, 'passed');
    const hasOwnHpLostT10 = Object.prototype.hasOwnProperty.call(
      rawDiffGate,
      'hpLostThroughTide10',
    );
    const hpLostT10 = hasOwnHpLostT10 ? rawDiffGate['hpLostThroughTide10'] : undefined;
    const isValidHpLostNum =
      typeof hpLostT10 === 'number' && Number.isFinite(hpLostT10) && hpLostT10 >= 0;
    const hpLostLabel =
      !hasOwnHpLostT10 || hpLostT10 === null || hpLostT10 === undefined
        ? 'n/a'
        : safeScalarString(hpLostT10);
    if (rawDiffAlarmsLen > 0) {
      diffGateLines = [];
      const allowMissingTimelineNullHp =
        hpLostT10 === null &&
        isValidMissingTimelineDifficultyGateNull(
          report as unknown as Record<string, unknown>,
          rawDiffGate,
          rawDiffAlarms,
        );
      if (evaluated !== true || passed !== false) {
        diffGateLines.push(
          `  difficultyGate: <invalid> (inconsistent: alarms=${rawDiffAlarmsLen} with evaluated=${safeScalarString(evaluated)}, passed=${safeScalarString(passed)})`,
        );
      } else if (!(hasOwnHpLostT10 && (isValidHpLostNum || allowMissingTimelineNullHp))) {
        diffGateLines.push(
          `  difficultyGate: <invalid> (inconsistent: evaluated=true with invalid hpLostThroughTide10=${hpLostLabel})`,
        );
      }
      for (let i = 0; i < rawDiffAlarmsLen; i += 1) {
        if (!Object.prototype.hasOwnProperty.call(rawDiffAlarms, i)) {
          diffGateLines.push('  <invalid>');
          continue;
        }
        const alarm: unknown = rawDiffAlarms[i];
        const msg = isPlainRecord(alarm) ? readOwnRecordProp(alarm, 'message') : undefined;
        diffGateLines.push(
          typeof msg === 'string' && msg.trim().length > 0 ? `  ${msg}` : '  <invalid>',
        );
      }
    } else {
      let gateStatus: string;
      if (evaluated === true) {
        if (passed === true) {
          const allowMissingTimelineNullHp =
            hpLostT10 === null &&
            isValidMissingTimelineDifficultyGateNull(
              report as unknown as Record<string, unknown>,
              rawDiffGate,
              rawDiffAlarms,
            );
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
    (g.startTide ?? null) !== null ? ` startTide=T${safeScalarString(g.startTide)}` : '';
  const preAppliedCount = safeArrayLength(g.preAppliedUpgrades) ?? 0;
  const preAppliedNote = preAppliedCount > 0 ? `(pre=${preAppliedCount})` : '';
  let seenKindsStr: string;
  if (isPlainRecord(g.seenAshlingKinds)) {
    try {
      seenKindsStr =
        Object.entries(g.seenAshlingKinds)
          .map(([kind, count]) => `${kind}:${safeScalarString(count)}`)
          .join(', ') || 'none';
    } catch {
      seenKindsStr = '<invalid>';
    }
  } else {
    seenKindsStr = '<invalid>';
  }
  const coverageWarnings: string[] = [];
  const appendEntityCoverageWarning = (labelKey: string, value: unknown): void => {
    const badReason = safeFormatInvalidEntityIdListReason(value);
    if (badReason !== null) {
      coverageWarnings.push(`${labelKey}=<invalid: ${badReason}>`);
    } else if (safeIsArray(value) && (safeArrayLength(value) ?? 0) > 0) {
      coverageWarnings.push(`${labelKey}=[${Array.prototype.join.call(value, ', ')}]`);
    }
  };
  appendEntityCoverageWarning('unrecognizedAshlings', g.unrecognizedAshlingKinds);
  appendEntityCoverageWarning('unrecognizedCards', g.unrecognizedOfferedCardIds);
  const coverageLine = `  coverage: seenKinds=${seenKindsStr}${coverageWarnings.length > 0 ? ` WARN(${coverageWarnings.join('; ')})` : ''}`;
  const gameHashStr = `${safeScalarString(env?.gameTreeHash ?? 'n/a')}${env?.gameDirty === true ? '(dirty)' : ''}`;
  const qaHashStr = `${safeScalarString(env?.qaHarnessTreeHash ?? 'n/a')}${env?.qaHarnessDirty === true ? '(dirty)' : ''}`;
  const stressTargetsNote =
    report.mode === 'stress'
      ? ` stressTargets=${safeScalarString(g.stressTargetCount ?? 'n/a')}`
      : '';
  const redlineRatio = computeDisplayRatio(g.redlineFrames, g.combatFrames, g.redlineFrameRatio);
  const overheatedRatio = computeDisplayRatio(
    g.overheatedFrames,
    g.combatFrames,
    g.overheatedFrameRatio,
  );
  let tier0Ratio: number | null = null;
  if (
    safeIsArray(g.throttleTierFrames) &&
    safeArrayLength(g.throttleTierFrames) === 4 &&
    typeof g.combatFrames === 'number' &&
    Number.isInteger(g.combatFrames) &&
    g.combatFrames > 0
  ) {
    let tierSum = 0;
    let allValidTiers = true;
    for (let ti = 0; ti < 4; ti += 1) {
      if (!Object.prototype.hasOwnProperty.call(g.throttleTierFrames, ti)) {
        allValidTiers = false;
        break;
      }
      const count: unknown = g.throttleTierFrames[ti];
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
        allValidTiers = false;
        break;
      }
      tierSum += count;
    }
    if (allValidTiers && Number.isFinite(tierSum) && tierSum > 0) {
      tier0Ratio = (g.throttleTierFrames[0] as number) / tierSum;
    }
  }
  const hitstopFrozenRatio = computeDisplayRatio(
    p?.hitstopFrozenFrames ?? Number.NaN,
    g.combatFrames,
    p?.hitstopFrozenFrameRatio ?? Number.NaN,
  );

  let bossStr: string;
  const bossLen = safeArrayLength(g.bossEncounters);
  if (!safeIsArray(g.bossEncounters) || bossLen === null) {
    bossStr = '<invalid>';
  } else if (bossLen === 0) {
    bossStr = 'no';
  } else {
    const bossParts: string[] = [];
    for (let i = 0; i < bossLen; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(g.bossEncounters, i)) {
        bossParts.push('<invalid>');
        continue;
      }
      const b: unknown = g.bossEncounters[i];
      if (!isPlainRecord(b)) {
        bossParts.push('<invalid>');
        continue;
      }
      bossParts.push(
        `T${safeScalarString(readOwnRecordProp(b, 'tide'))}:${readOwnRecordProp(b, 'defeated') ? 'defeated' : 'alive'}`,
      );
    }
    bossStr = bossParts.join(',');
  }

  let screenshotsLine: string;
  const screenshotsLen = safeArrayLength(report.screenshots);
  if (!safeIsArray(report.screenshots) || screenshotsLen === null) {
    screenshotsLine = '  screenshots (<invalid>): <invalid>';
  } else if (screenshotsLen === 0) {
    screenshotsLine = '  screenshots (0): none';
  } else {
    const shotParts: string[] = [];
    for (let i = 0; i < screenshotsLen; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(report.screenshots, i)) {
        shotParts.push('<invalid>');
        continue;
      }
      const s: unknown = report.screenshots[i];
      if (!isPlainRecord(s)) {
        shotParts.push('<invalid>');
        continue;
      }
      shotParts.push(
        `${safeScalarString(readOwnRecordProp(s, 'key'))}=${safeScalarString(readOwnRecordProp(s, 'path'))}(${safeScalarString(readOwnRecordProp(s, 'bytes'))}B)`,
      );
    }
    screenshotsLine = `  screenshots (${screenshotsLen}): ${shotParts.join(' | ')}`;
  }

  const wallSecLabel =
    typeof p?.wallDurationMs === 'number' && Number.isFinite(p.wallDurationMs)
      ? `${(p.wallDurationMs / 1000).toFixed(2)}s`
      : 'n/a';
  const pRecord = p as unknown as Record<string, unknown> | null;
  const envRecord = env as unknown as Record<string, unknown> | null;
  const rawViewport = envRecord !== null ? readOwnRecordProp(envRecord, 'viewport') : undefined;
  const viewport = isPlainRecord(rawViewport) ? rawViewport : null;
  const vpWidth = viewport !== null ? readOwnRecordProp(viewport, 'width') : undefined;
  const vpHeight = viewport !== null ? readOwnRecordProp(viewport, 'height') : undefined;
  const vpDpr = viewport !== null ? readOwnRecordProp(viewport, 'dpr') : undefined;
  const vpMobileNote =
    viewport !== null && readOwnRecordProp(viewport, 'mobile') === true ? '(mobile)' : '';
  const rawRafDtMs = pRecord !== null ? readOwnRecordProp(pRecord, 'rafDtMs') : undefined;
  const rafDtMs = isPlainRecord(rawRafDtMs) ? rawRafDtMs : null;
  const rafDtP50 = rafDtMs !== null ? readOwnRecordProp(rafDtMs, 'p50') : undefined;
  const rafDtP95 = rafDtMs !== null ? readOwnRecordProp(rafDtMs, 'p95') : undefined;
  const rafDtP99 = rafDtMs !== null ? readOwnRecordProp(rafDtMs, 'p99') : undefined;
  const rawCombatFrameWorkMs =
    pRecord !== null ? readOwnRecordProp(pRecord, 'combatFrameWorkMs') : undefined;
  const combatFrameWorkMs = isPlainRecord(rawCombatFrameWorkMs) ? rawCombatFrameWorkMs : null;
  const combatWorkP50 =
    combatFrameWorkMs !== null ? readOwnRecordProp(combatFrameWorkMs, 'p50') : undefined;
  const combatWorkP95 =
    combatFrameWorkMs !== null ? readOwnRecordProp(combatFrameWorkMs, 'p95') : undefined;
  const combatWorkP99 =
    combatFrameWorkMs !== null ? readOwnRecordProp(combatFrameWorkMs, 'p99') : undefined;
  const rawSimActiveCombatFrameWorkMs =
    pRecord !== null ? readOwnRecordProp(pRecord, 'simActiveCombatFrameWorkMs') : undefined;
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
  const rawHeapSummary = pRecord !== null ? readOwnRecordProp(pRecord, 'heapSummary') : undefined;
  const heapSummary = isPlainRecord(rawHeapSummary) ? rawHeapSummary : null;
  const heapSlope =
    heapSummary !== null ? readOwnRecordProp(heapSummary, 'slopeMbPer1kFrames') : undefined;
  const ownPhaserMode = envRecord !== null ? readOwnRecordProp(envRecord, 'phaserMode') : undefined;
  const phaserModeStr = safeScalarString(ownPhaserMode ?? 'n/a');
  const ownReducedMotion =
    envRecord !== null ? readOwnRecordProp(envRecord, 'reducedMotion') : undefined;
  const reducedMotionNote = ownReducedMotion === true ? ' WARN(reducedMotion=true)' : '';
  const ownSteadyStartMb =
    pRecord !== null ? readOwnRecordProp(pRecord, 'cdpPostGcSteadyStartMb') : undefined;
  const steadyHeapNote =
    pRecord !== null && typeof ownSteadyStartMb === 'number' && Number.isFinite(ownSteadyStartMb)
      ? ` steadyDelta=${safeScalarString(readOwnRecordProp(pRecord, 'cdpSteadyRetainedDeltaMb') ?? 'n/a')}MB(lazy=${safeScalarString(readOwnRecordProp(pRecord, 'cdpLazyHydrationDeltaMb') ?? 'n/a')}MB@f${safeScalarString(readOwnRecordProp(pRecord, 'cdpPostGcSteadyStartFrame') ?? 'n/a')})`
      : '';

  return [
    `[${safeLabel}] outcome=${safeScalarString(g.outcome)} turret=${safeScalarString(g.turretId)} (sim=${safeScalarString(g.simTurretId)}, confirmed=${safeScalarString(g.selectedTurretConfirmed ?? 'n/a')}, load=${safeScalarString(g.metaLoadStatus ?? 'n/a')}) policy=${safeScalarString(env?.policyVersion)} seed=${safeScalarString(g.seed)}/${safeScalarString(g.requestedSeed)}${startTideNote} hp=${safeScalarString(g.finalHp ?? 'n/a')}/${safeScalarString(g.maxHp ?? 'n/a')} ash=+${safeScalarString(g.lastRunAshEarned ?? 'n/a')} vp=${safeScalarString(vpWidth)}x${safeScalarString(vpHeight)}@${safeScalarString(vpDpr)}x${vpMobileNote} pace=${safeScalarString(env?.pace)} tpf=${safeScalarString(report.ticksPerFrame)} noHitstop=${safeScalarString(report.noHitstop)} game=${gameHashStr} qa=${qaHashStr} phaser=${phaserModeStr}${stressTargetsNote}${reducedMotionNote}`,
    `  gameplay: tide=${safeScalarString(g.finalTide)} tick=${safeScalarString(g.finalTick)} frames=${safeScalarString(g.renderedFrames)}(measured=${safeScalarString(g.measuredFrames)}${warmupNote}) kills=${safeScalarString(g.kills)} redline=${formatDisplayRatioPct(redlineRatio)} overheated=${formatDisplayRatioPct(overheatedRatio)} t0=${formatDisplayRatioPct(tier0Ratio)} overheats=${safeScalarString(g.overheatCount)} throttleDown=${safeScalarString(g.throttleDownCount)} throttleUp=${safeScalarString(g.throttleUpCount)}(obs=${safeScalarString(g.observedThrottleChanges)}) upgrades=${safeScalarString(g.upgradesPickedCount)}${preAppliedNote} boss=${bossStr} damageOverlapsPeak=${safeScalarString(g.damageOverlapsPeak)} consoleErrors=${safeScalarString(g.consoleErrorCount)}`,
    `  hpByTide: ${hpCurve}`,
    ...diffGateLines,
    `  peaksByTide: ${peaks}`,
    coverageLine,
    `  perf: wall=${wallSecLabel}${pauseNote} combatFps=${safeScalarString(p?.combatEffectiveFps)} allFps=${safeScalarString(p?.effectiveFps)} rafDt(p50/p95/p99)=${safeScalarString(rafDtP50)}/${safeScalarString(rafDtP95)}/${safeScalarString(rafDtP99)}ms combatWork(p50/p95/p99)=${safeScalarString(combatWorkP50)}/${safeScalarString(combatWorkP95)}/${safeScalarString(combatWorkP99)}ms simActive=${safeScalarString(simActiveWorkP50)}/${safeScalarString(simActiveWorkP95)}/${safeScalarString(simActiveWorkP99)}ms frz=${formatDisplayRatioPct(hitstopFrozenRatio)} longTasks(boot=${safeScalarString(p?.bootLongTaskCount)}/combat=${safeScalarString(p?.combatLongTaskCount)}, combatMax=${safeScalarString(p?.combatMaxLongTaskMs)}ms) heapSlope=${safeScalarString(heapSlope ?? 'n/a')}MB/1kf gcDelta=${safeScalarString(p?.cdpRetainedDeltaMb ?? 'n/a')}MB${steadyHeapNote} cdpHeap=${safeScalarString(p?.cdpJsHeapUsedMb ?? 'n/a')}MB coi=${safeScalarString(env?.crossOriginIsolated)} timerRes=${safeScalarString(env?.timerResolutionMs)}ms renderer=${safeScalarString(env?.rendererType)}`,
    screenshotsLine,
  ].join('\n');
}

export function formatPolicyPairSummary(
  tacticalReport: PlaytestRunReport,
  pairEval: PolicyPairGateEvaluation,
): string {
  const g =
    isPlainRecord(tacticalReport) && isPlainRecord(tacticalReport['gameplay'])
      ? (tacticalReport['gameplay'] as unknown as PlaytestRunReport['gameplay'])
      : null;
  const redlineRatio =
    g !== null ? computeDisplayRatio(g.redlineFrames, g.combatFrames, g.redlineFrameRatio) : null;
  const evalObj = isPlainRecord(pairEval) ? pairEval : null;
  const rawTier0 = evalObj?.['tacticalTier0Ratio'];
  const tier0Ratio =
    typeof rawTier0 === 'number' && Number.isFinite(rawTier0) ? rawTier0 : null;
  const rawAlarms = evalObj?.['alarms'];
  const alarmLen = safeArrayLength(rawAlarms);
  const alarmCount = alarmLen !== null ? String(alarmLen) : 'n/a';
  return `[PolicyPairGate] turret=${safeScalarString(g?.turretId ?? 'n/a')} passed=${safeScalarString(evalObj?.['passed'])} tacticalTier0Ratio=${formatDisplayRatioPct(tier0Ratio)} redline=${formatDisplayRatioPct(redlineRatio)} alarms=${alarmCount}`;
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
  let spreadRatio: number;
  if (medianRaw > 0) {
    const diff = maxRaw - minRaw;
    const rawRatio = Number.isFinite(diff)
      ? diff / medianRaw
      : maxRaw / medianRaw - minRaw / medianRaw;
    spreadRatio = Number.isFinite(rawRatio) ? roundMetric(rawRatio, 4) : Number.POSITIVE_INFINITY;
  } else if (sampleCount >= 2 && maxRaw > minRaw) {
    spreadRatio = Number.POSITIVE_INFINITY;
  } else {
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
      (hasNonPositive || !Number.isFinite(spreadRatio) || spreadRatio > safeThreshold),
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

type ExoticObjectPredicate = (value: unknown) => boolean;

const REFLECT_APPLY = Reflect.apply;
const FINALIZATION_UNREGISTER_DUMMY_TOKEN: Readonly<Record<string, never>> = Object.freeze({});
const EMPTY_PROBE_ARGS: readonly unknown[] = Object.freeze([]);
const HEADER_PROBE_ARGS: readonly unknown[] = Object.freeze(['x']);
const UNREGISTER_PROBE_ARGS: readonly unknown[] = Object.freeze([
  FINALIZATION_UNREGISTER_DUMMY_TOKEN,
]);

function loadNodeUtilExoticInfo(): {
  readonly predicates: readonly ExoticObjectPredicate[];
  readonly isProxy: ExoticObjectPredicate | null;
} {
  try {
    const loader: unknown =
      typeof process === 'object' && process !== null
        ? Reflect.get(process, 'getBuiltinModule')
        : undefined;
    if (typeof loader !== 'function') {
      return { predicates: [], isProxy: null };
    }
    const utilMod: unknown = (loader as (id: string) => unknown).call(process, 'node:util');
    if (typeof utilMod !== 'object' || utilMod === null) {
      return { predicates: [], isProxy: null };
    }
    const typesObj: unknown = Reflect.get(utilMod, 'types');
    if (typeof typesObj !== 'object' || typesObj === null) {
      return { predicates: [], isProxy: null };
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
    let isProxy: ExoticObjectPredicate | null = null;
    for (let i = 0; i < predicateNames.length; i += 1) {
      const name = predicateNames[i]!;
      const fn: unknown = Reflect.get(typesObj, name);
      if (typeof fn === 'function') {
        const pred = fn as ExoticObjectPredicate;
        predicates.push(pred);
        if (name === 'isProxy') {
          isProxy = pred;
        }
      }
    }
    return { predicates, isProxy };
  } catch {
    return { predicates: [], isProxy: null };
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

function loadNativeBrandProbes(): readonly ExoticObjectPredicate[] {
  const root: object = globalThis;
  const candidates: readonly (ExoticObjectPredicate | null)[] = [
    makeGetterBrandProbe(root, ['URL'], 'href'),
    makeGetterBrandProbe(root, ['URLSearchParams'], 'size'),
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
    makeGetterBrandProbe(root, ['BroadcastChannel'], 'name'),
    makeGetterBrandProbe(root, ['ReadableStream'], 'locked'),
    makeGetterBrandProbe(root, ['WritableStream'], 'locked'),
    makeGetterBrandProbe(root, ['TransformStream'], 'readable'),
    makeGetterBrandProbe(root, ['DOMException'], 'code'),
    makeGetterBrandProbe(root, ['TextEncoderStream'], 'encoding'),
    makeGetterBrandProbe(root, ['TextDecoderStream'], 'encoding'),
    makeGetterBrandProbe(root, ['CompressionStream'], 'readable'),
    makeGetterBrandProbe(root, ['DecompressionStream'], 'readable'),
    makeGetterBrandProbe(root, ['Crypto'], 'subtle'),
    makeMethodBrandProbe(root, ['Intl', 'DateTimeFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'NumberFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'Collator'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'PluralRules'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'RelativeTimeFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'ListFormat'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'Segmenter'], 'resolvedOptions'),
    makeMethodBrandProbe(root, ['Intl', 'DisplayNames'], 'resolvedOptions'),
    makeGetterBrandProbe(root, ['Intl', 'Locale'], 'baseName'),
    makeMethodBrandProbe(root, ['Intl', 'DurationFormat'], 'resolvedOptions'),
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
  const optRec = isPlainRecord(options) ? options : null;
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

  if (!isPlainRecord(verification)) {
    const kind =
      verification === null ? 'null' : safeIsArray(verification) ? 'array' : typeof verification;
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
  const run1Validation = validateRunReport('Run 1', rawRun1 as PlaytestRunReport, validationOptions);
  const run2Validation = validateRunReport('Run 2', rawRun2 as PlaytestRunReport, validationOptions);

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
  const rawMismatchesLen = safeArrayLength(rawMismatches);
  if (!safeIsArray(rawMismatches) || rawMismatchesLen === null) {
    rawMismatchesValid = false;
    const kind =
      rawMismatches === null ? 'null' : safeIsArray(rawMismatches) ? 'array' : typeof rawMismatches;
    pushUniqueMismatch({
      field: 'verification.mismatches',
      run1: `<invalid:${kind}>`,
      run2: null,
    });
  } else {
    for (let i = 0; i < rawMismatchesLen; i += 1) {
      try {
        if (!Object.prototype.hasOwnProperty.call(rawMismatches, i)) {
          rawMismatchesValid = false;
          pushUniqueMismatch({
            field: `verification.mismatches[${i}]`,
            run1: '<sparse-hole>',
            run2: null,
          });
          continue;
        }
        const entry: unknown = rawMismatches[i];
        if (!isPlainRecord(entry)) {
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
      } catch {
        rawMismatchesValid = false;
        pushUniqueMismatch({
          field: `verification.mismatches[${i}]`,
          run1: '<unreadable-entry>',
          run2: null,
        });
      }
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

  const r1Rec = isPlainRecord(rawRun1) ? rawRun1 : null;
  const r2Rec = isPlainRecord(rawRun2) ? rawRun2 : null;
  const g1Raw = r1Rec !== null ? readOwnRecordProp(r1Rec, 'gameplay') : undefined;
  const g2Raw = r2Rec !== null ? readOwnRecordProp(r2Rec, 'gameplay') : undefined;
  const e1Raw = r1Rec !== null ? readOwnRecordProp(r1Rec, 'environment') : undefined;
  const e2Raw = r2Rec !== null ? readOwnRecordProp(r2Rec, 'environment') : undefined;
  const g1Rec = isPlainRecord(g1Raw) ? g1Raw : null;
  const g2Rec = isPlainRecord(g2Raw) ? g2Raw : null;
  const e1Rec = isPlainRecord(e1Raw) ? e1Raw : null;
  const e2Rec = isPlainRecord(e2Raw) ? e2Raw : null;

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

  // [R90-7] Independently re-run compareDeterminism whenever both runs have gameplay & environment sections
  // so tampered `{ verified: true, mismatches: [] }` payloads can never hide cross-run divergence or paired invalidity.
  if (g1Rec !== null && g2Rec !== null && e1Rec !== null && e2Rec !== null) {
    try {
      const recomputedMismatches = compareDeterminism(
        rawRun1 as PlaytestRunReport,
        rawRun2 as PlaytestRunReport,
        {
          allowDirty: validationOptions.allowDirty === true,
          allowUnrecognizedEntities: validationOptions.allowUnrecognizedEntities === true,
        },
      );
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
      const listLen = safeArrayLength(list);
      if (safeIsArray(list) && listLen !== null) {
        for (let j = 0; j < listLen; j += 1) {
          try {
            if (Object.prototype.hasOwnProperty.call(list, j)) {
              const item: unknown = list[j];
              if (typeof item === 'string') {
                existingMessages.add(item);
              }
            }
          } catch {
            // Ignore unreadable entries from hostile arrays/proxies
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
  if (r1Rec !== null) {
    let run1ObservedIssues: readonly string[];
    try {
      run1ObservedIssues = validateDeterminismObservedCombatExecution(
        rawRun1 as PlaytestRunReport,
        'run1',
      );
    } catch {
      run1ObservedIssues = ['run1: unreadable/corrupted report field during observed combat check'];
    }
    appendUncoveredProvenanceIssues('run1.provenance', 'run1', run1ObservedIssues);
  }
  if (r2Rec !== null) {
    let run2ObservedIssues: readonly string[];
    try {
      run2ObservedIssues = validateDeterminismObservedCombatExecution(
        rawRun2 as PlaytestRunReport,
        'run2',
      );
    } catch {
      run2ObservedIssues = ['run2: unreadable/corrupted report field during observed combat check'];
    }
    appendUncoveredProvenanceIssues('run2.provenance', 'run2', run2ObservedIssues);
  }

  // [R102-6] Enforce optional caller-supplied expected run options (via 3rd arg and/or own options.expectedOptions)
  const enforceExpectedOptionsSource = (sourceField: string, rawExpected: unknown): void => {
    if (!isPlainRecord(rawExpected)) {
      const kind =
        rawExpected === null ? 'null' : safeIsArray(rawExpected) ? 'array' : typeof rawExpected;
      pushUniqueMismatch({
        field: sourceField,
        run1: `<invalid:${kind}>`,
        run2: null,
      });
      return;
    }
    try {
      const optionMismatches = collectDeterminismExpectedOptionMismatches(
        rawExpected,
        rawRun1 as PlaytestRunReport,
        rawRun2 as PlaytestRunReport,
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
