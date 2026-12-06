/// <reference path="./node-env.d.ts" />
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TurretId } from '../../src/data/types.ts';
import { MIN_VALID_SCREENSHOT_BYTES } from './cdp.ts';
import { LIVE_CARD_POOL_COUNTS, PLAYTEST_TURRET_IDS, isSupportedPlaytestTurret } from './meta-seed.ts';
import { DEFAULT_PLAYTEST_PORT, DEFAULT_TMP_ROOT } from './process-manager.ts';
import {
  DEFAULT_NORMAL_MAX_FRAMES,
  DEFAULT_STRESS_MAX_FRAMES,
  DEFAULT_STRESS_WARMUP_FRAMES,
  runDeterminismVerification,
  runPlaytest,
} from './runner.ts';
import {
  evaluateComparableMultiRunSpread,
  evaluateMultiRunSpread,
  evaluatePolicyPairGate,
  formatInvalidEntityIdListReason,
  isValidTimerResolutionMs,
  validateCoreSingleRunProvenance,
  validateOutcomeHpBounds,
  validateSimActiveCombatFrameWorkMs,
  validateThrottleAndRedlineConsistency,
  type ComparableMultiRunSpreadResult,
} from './stats.ts';
import type {
  BotPolicyName,
  ChromeFramePace,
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
    '  --viewport=<WxH>               Viewport dimensions (default: 1280x720)',
    '  --dpr=<number>                 Device scale factor 0.5..4 (default: 1)',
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
  if (!Number.isInteger(num) || num < 0 || num > 0xffffffff) {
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
        break;
      }
      case '--dpr': {
        dpr = parseDprArg(consumeValue().trim());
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
  const g = report.gameplay;
  const errors: string[] = [];
  const pushUniqueError = (msg: string): void => {
    if (!errors.includes(msg)) {
      errors.push(msg);
    }
  };

  if (g.metaLoadStatus !== 'ok') {
    errors.push(
      `[${label}] Meta save load status mismatch: expected "ok", got "${String(g.metaLoadStatus)}"`,
    );
  }
  if (report.mode === 'normal' && g.selectedTurretConfirmed !== g.turretId) {
    errors.push(
      `[${label}] Selected turret mismatch: requested "${g.turretId}", confirmed "${String(g.selectedTurretConfirmed)}"`,
    );
  }
  if (report.mode === 'normal' || report.mode === 'stress') {
    const expectedSimTurretId = report.mode === 'stress' ? 'autocannon' : g.turretId;
    if (g.simTurretId !== expectedSimTurretId) {
      errors.push(
        `[${label}] Sim turret mismatch: expected "${expectedSimTurretId}" for mode="${report.mode}", reported "${String(g.simTurretId)}"`,
      );
    }
  }
  const coreProvenanceIssues = validateCoreSingleRunProvenance(report, label, {
    allowNormalTimeout: options?.allowTimeout === true,
    verboseTimeoutMessage: true,
  });
  for (let i = 0; i < coreProvenanceIssues.length; i += 1) {
    pushUniqueError(`[${label}] ${coreProvenanceIssues[i]!}`);
  }
  const hpBoundIssues = validateOutcomeHpBounds(report, label, {
    enforceDefeatZeroHp: true,
  });
  for (let i = 0; i < hpBoundIssues.length; i += 1) {
    pushUniqueError(`[${label}] ${hpBoundIssues[i]!}`);
  }
  const simActiveIssues = validateSimActiveCombatFrameWorkMs(report, label);
  for (let i = 0; i < simActiveIssues.length; i += 1) {
    pushUniqueError(`[${label}] ${simActiveIssues[i]!}`);
  }
  const consistencyIssues = validateThrottleAndRedlineConsistency(report, label);
  for (let i = 0; i < consistencyIssues.length; i += 1) {
    pushUniqueError(`[${label}] ${consistencyIssues[i]!}`);
  }
  const badAshlingReason = formatInvalidEntityIdListReason(g.unrecognizedAshlingKinds);
  if (badAshlingReason !== null) {
    errors.push(`[${label}] Invalid gameplay.unrecognizedAshlingKinds: ${badAshlingReason}`);
  } else if (
    g.unrecognizedAshlingKinds.length > 0 &&
    options?.allowUnrecognizedEntities !== true
  ) {
    errors.push(
      `[${label}] Unrecognized ashling kind(s): [${Array.prototype.join.call(g.unrecognizedAshlingKinds, ', ')}] (update bot-policy catalog or pass allowUnrecognizedEntities: true)`,
    );
  }
  const badCardReason = formatInvalidEntityIdListReason(g.unrecognizedOfferedCardIds);
  if (badCardReason !== null) {
    errors.push(`[${label}] Invalid gameplay.unrecognizedOfferedCardIds: ${badCardReason}`);
  } else if (
    g.unrecognizedOfferedCardIds.length > 0 &&
    options?.allowUnrecognizedEntities !== true
  ) {
    errors.push(
      `[${label}] Unrecognized offered card/tuning ID(s): [${Array.prototype.join.call(g.unrecognizedOfferedCardIds, ', ')}] (update bot-policy catalog or pass allowUnrecognizedEntities: true)`,
    );
  }
  if (
    !isValidTimerResolutionMs(
      report.environment?.crossOriginIsolated,
      report.environment?.timerResolutionMs,
    )
  ) {
    errors.push(
      `[${label}] Invalid environment.timerResolutionMs=${String(report.environment?.timerResolutionMs)} for crossOriginIsolated=${String(report.environment?.crossOriginIsolated)}`,
    );
  }
  if (g.seed === null || g.seed !== g.requestedSeed) {
    errors.push(
      `[${label}] Seed mismatch: requested ${g.requestedSeed}, reported ${String(g.seed)}`,
    );
  }
  if ((g.requestedStartTide ?? null) !== (g.startTide ?? null)) {
    errors.push(
      `[${label}] Start tide mismatch: requested ${String(g.requestedStartTide ?? null)}, reported ${String(g.startTide ?? null)}`,
    );
  }
  if (
    typeof g.consoleErrorCount !== 'number' ||
    !Number.isFinite(g.consoleErrorCount) ||
    g.consoleErrorCount !== 0 ||
    report.consoleErrors.length > 0
  ) {
    const countLabel =
      typeof g.consoleErrorCount === 'number' &&
      Number.isFinite(g.consoleErrorCount) &&
      g.consoleErrorCount >= 0
        ? String(Math.max(g.consoleErrorCount, report.consoleErrors.length))
        : String(g.consoleErrorCount);
    errors.push(`[${label}] Captured ${countLabel} runtime/console error(s)`);
  }
  if (Array.isArray(report.screenshots)) {
    for (let i = 0; i < report.screenshots.length; i += 1) {
      const shot = report.screenshots[i]!;
      if (
        typeof shot.bytes !== 'number' ||
        !Number.isFinite(shot.bytes) ||
        shot.bytes < MIN_VALID_SCREENSHOT_BYTES
      ) {
        errors.push(
          `[${label}] Screenshot "${shot.key}" is undersized (${String(shot.bytes)} bytes < ${MIN_VALID_SCREENSHOT_BYTES} bytes): ${shot.path}`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

function printConsoleErrors(label: string, report: PlaytestRunReport): void {
  if (report.consoleErrors.length === 0 && report.gameplay.consoleErrorCount === 0) {
    return;
  }
  const count = Math.max(report.gameplay.consoleErrorCount, report.consoleErrors.length);
  console.error(`[${label}] [Console Errors] ${count} error(s) captured:`);
  for (let i = 0; i < report.consoleErrors.length; i += 1) {
    const err = report.consoleErrors[i]!;
    console.error(`  - [${label}] [${err.source}] ${err.text}`);
  }
}

function computeDisplayRatio(
  rawCount: number,
  combatFrames: number,
  storedRatio: number,
): number {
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
  return storedRatio;
}

export function formatRunSummary(label: string, report: PlaytestRunReport): string {
  const g = report.gameplay;
  const p = report.performance;
  const env = report.environment;
  const peaks = Object.entries(g.peakConcurrentByTide)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([tide, count]) => `T${tide}:${count}`)
    .join(', ');
  const pauseNote = p.screenshotPauseMs > 0 ? ` (shotPause=${p.screenshotPauseMs}ms)` : '';
  const warmupNote = p.warmupFrames > 0 ? ` warmup=${p.warmupFrames}` : '';

  const hpCurve = g.tideTimeline
    .map((entry) => `T${entry.tide}:${entry.hpEnd ?? 'n/a'}(-${entry.hpLost})`)
    .join(', ');
  const diffGateLines =
    report.difficultyGate.alarms.length > 0
      ? report.difficultyGate.alarms.map((a) => `  ${a.message}`)
      : [
          `  difficultyGate: ${report.difficultyGate.evaluated ? 'PASS' : 'N/A'} (T1-T10 hpLost=${String(report.difficultyGate.hpLostThroughTide10 ?? 'n/a')})`,
        ];

  const startTideNote = (g.startTide ?? null) !== null ? ` startTide=T${g.startTide}` : '';
  const preAppliedCount = g.preAppliedUpgrades?.length ?? 0;
  const preAppliedNote = preAppliedCount > 0 ? `(pre=${preAppliedCount})` : '';
  const seenKindsStr = Object.entries(g.seenAshlingKinds ?? {})
    .map(([kind, count]) => `${kind}:${count}`)
    .join(', ');
  const coverageWarnings: string[] = [];
  if ((g.unrecognizedAshlingKinds?.length ?? 0) > 0) {
    coverageWarnings.push(`unrecognizedAshlings=[${g.unrecognizedAshlingKinds.join(', ')}]`);
  }
  if ((g.unrecognizedOfferedCardIds?.length ?? 0) > 0) {
    coverageWarnings.push(`unrecognizedCards=[${g.unrecognizedOfferedCardIds.join(', ')}]`);
  }
  const coverageLine = `  coverage: seenKinds=${seenKindsStr || 'none'}${coverageWarnings.length > 0 ? ` WARN(${coverageWarnings.join('; ')})` : ''}`;
  const gameHashStr = `${env.gameTreeHash ?? 'n/a'}${env.gameDirty === true ? '(dirty)' : ''}`;
  const redlineRatio = computeDisplayRatio(g.redlineFrames, g.combatFrames, g.redlineFrameRatio);
  const overheatedRatio = computeDisplayRatio(
    g.overheatedFrames,
    g.combatFrames,
    g.overheatedFrameRatio,
  );
  const hitstopFrozenRatio = computeDisplayRatio(
    p.hitstopFrozenFrames,
    g.combatFrames,
    p.hitstopFrozenFrameRatio,
  );

  return [
    `[${label}] outcome=${g.outcome} turret=${g.turretId} (sim=${g.simTurretId}, confirmed=${g.selectedTurretConfirmed ?? 'n/a'}, load=${g.metaLoadStatus ?? 'n/a'}) policy=${env.policyVersion} seed=${String(g.seed)}/${g.requestedSeed}${startTideNote} hp=${String(g.finalHp ?? 'n/a')}/${String(g.maxHp ?? 'n/a')} ash=+${String(g.lastRunAshEarned ?? 'n/a')} vp=${env.viewport.width}x${env.viewport.height}@${env.viewport.dpr}x pace=${env.pace} tpf=${report.ticksPerFrame} noHitstop=${String(report.noHitstop)} game=${gameHashStr}`,
    `  gameplay: tide=${g.finalTide} tick=${g.finalTick} frames=${g.renderedFrames}(measured=${g.measuredFrames}${warmupNote}) kills=${g.kills} redline=${(redlineRatio * 100).toFixed(1)}% overheated=${(overheatedRatio * 100).toFixed(1)}% overheats=${g.overheatCount} throttleDown=${g.throttleDownCount} throttleUp=${g.throttleUpCount}(obs=${g.observedThrottleChanges}) upgrades=${g.upgradesPickedCount}${preAppliedNote} boss=${g.bossEncounters.length > 0 ? g.bossEncounters.map((b) => `T${b.tide}:${b.defeated ? 'defeated' : 'alive'}`).join(',') : 'no'} damageOverlapsPeak=${g.damageOverlapsPeak} consoleErrors=${g.consoleErrorCount}`,
    `  hpByTide: ${hpCurve || 'none'}`,
    ...diffGateLines,
    `  peaksByTide: ${peaks || 'none'}`,
    coverageLine,
    `  perf: wall=${(p.wallDurationMs / 1000).toFixed(2)}s${pauseNote} combatFps=${p.combatEffectiveFps} allFps=${p.effectiveFps} rafDt(p50/p95/p99)=${p.rafDtMs.p50}/${p.rafDtMs.p95}/${p.rafDtMs.p99}ms combatWork(p50/p95/p99)=${p.combatFrameWorkMs.p50}/${p.combatFrameWorkMs.p95}/${p.combatFrameWorkMs.p99}ms simActive=${p.simActiveCombatFrameWorkMs.p50}/${p.simActiveCombatFrameWorkMs.p95}/${p.simActiveCombatFrameWorkMs.p99}ms frz=${(hitstopFrozenRatio * 100).toFixed(1)}% longTasks(boot=${p.bootLongTaskCount}/combat=${p.combatLongTaskCount}, combatMax=${p.combatMaxLongTaskMs}ms) heapSlope=${p.heapSummary.slopeMbPer1kFrames ?? 'n/a'}MB/1kf gcDelta=${p.cdpRetainedDeltaMb ?? 'n/a'}MB cdpHeap=${p.cdpJsHeapUsedMb ?? 'n/a'}MB coi=${env.crossOriginIsolated} timerRes=${env.timerResolutionMs}ms renderer=${env.rendererType}`,
    `  screenshots (${report.screenshots.length}): ${report.screenshots.map((s) => `${s.key}=${s.path}(${s.bytes}B)`).join(' | ') || 'none'}`,
  ].join('\n');
}

export function formatPolicyPairSummary(
  tacticalReport: PlaytestRunReport,
  pairEval: PolicyPairGateEvaluation,
): string {
  const redlineRatio = computeDisplayRatio(
    tacticalReport.gameplay.redlineFrames,
    tacticalReport.gameplay.combatFrames,
    tacticalReport.gameplay.redlineFrameRatio,
  );
  return `[PolicyPairGate] turret=${tacticalReport.gameplay.turretId} passed=${String(pairEval.passed)} tacticalTier0Ratio=${(pairEval.tacticalTier0Ratio * 100).toFixed(1)}% redline=${(redlineRatio * 100).toFixed(1)}% alarms=${pairEval.alarms.length}`;
}

export function formatMultiRunSpreadSummary(
  reports: readonly Pick<PlaytestRunReport, 'performance'>[],
  warnThresholdRatio = 0.15,
): string {
  const samples = reports.map((report) => report.performance.combatFrameWorkMs.p50);
  const spread = evaluateMultiRunSpread(samples, warnThresholdRatio);
  const spreadPct = Number.isFinite(spread.spreadRatio)
    ? `${(spread.spreadRatio * 100).toFixed(1)}%`
    : 'Infinity';
  return `[MultiRunSpread] count=${spread.count} metric=combatFrameWorkMs.p50 min=${spread.min}ms median=${spread.median}ms max=${spread.max}ms spreadRatio=${spreadPct} highVarianceWarning=${String(spread.highVarianceWarning)}`;
}

export function formatComparableMultiRunSpreadSummary(
  result: ComparableMultiRunSpreadResult,
): string {
  const { spread } = result;
  const spreadPct = Number.isFinite(spread.spreadRatio)
    ? `${(spread.spreadRatio * 100).toFixed(1)}%`
    : 'Infinity';
  return `[MultiRunSpread] comparable=${String(result.comparable)} count=${spread.count} metric=combatFrameWorkMs.p50 min=${spread.min}ms median=${spread.median}ms max=${spread.max}ms spreadRatio=${spreadPct} highVarianceWarning=${String(spread.highVarianceWarning)} issues=${result.issues.length}`;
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
    if (!result.comparable) {
      for (let i = 0; i < result.issues.length; i += 1) {
        console.error(`  [INCOMPARABLE] ${result.issues[i]!}`);
      }
      process.exitCode = 1;
      return;
    }
    if (result.spread.highVarianceWarning) {
      const spreadPct = Number.isFinite(result.spread.spreadRatio)
        ? `${(result.spread.spreadRatio * 100).toFixed(1)}%`
        : 'Infinity';
      console.warn(
        `[MultiRunSpread] HIGH VARIANCE WARNING: spreadRatio=${spreadPct} (> 15%) — cross-build attribution requires interleaved A/B re-test.`,
      );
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
    port: args.port,
    tmpRoot: args.tmpRoot,
    ...(args.maxFrames !== undefined ? { maxFrames: args.maxFrames } : {}),
    ...(args.warmupFrames !== undefined ? { warmupFrames: args.warmupFrames } : {}),
    ...(args.pace !== undefined ? { pace: args.pace } : {}),
    ...(args.screenshotDir !== undefined ? { screenshotDir: args.screenshotDir } : {}),
    ...(args.chromePath !== undefined ? { chromePath: args.chromePath } : {}),
  };

  if (args.verifyDeterminism) {
    const verification = await runDeterminismVerification(runOptions);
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

    const v1 = validateRunReport('Run 1', verification.run1, { allowTimeout: args.allowTimeout });
    const v2 = validateRunReport('Run 2', verification.run2, { allowTimeout: args.allowTimeout });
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

  const validation = validateRunReport('Playtest', report, { allowTimeout: args.allowTimeout });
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
