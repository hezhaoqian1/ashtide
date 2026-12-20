/// <reference path="./node-env.d.ts" />
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES,
  evaluateBundleBudget,
  formatBundleBaselineLines,
  readBaselineBuildInfo,
  type BundleBudgetReport,
  type PreloadedBaselineBuildInfo,
} from './budget.ts';
import { validateGitRef } from './changelog.ts';
import { assembleReleasePackage, type ReleasePackageResult } from './package.ts';
import {
  WINDOWS_DEVICE_PREFIX_REGEX,
  WINDOWS_DRIVE_RELATIVE_REGEX,
} from './path-safety.ts';
import { isPrecompressiblePath } from './precompress.ts';
import {
  buildGzipCacheFromInventory,
  buildGzipCacheKey,
  compareCodePoint,
  verifyReproducibleBuild,
  type ReproVerificationReport,
} from './repro.ts';
import { normalizeReleaseTag } from './version.ts';
import {
  DEFAULT_VERIFY_MAX_MOBILE_WEBGL_PROGRAMS,
  DEFAULT_VERIFY_PORT,
  DEFAULT_VERIFY_SUBPATH,
  normalizeVerifySubpath,
  verifyReleaseArtifact,
  type ReleaseVerificationReport,
} from './verify.ts';

const MAX_SPAWN_BUFFER_BYTES = 16 * 1024 * 1024;
const ASCII_CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

function validateChromePath(rawChromePath: string): string {
  if (typeof rawChromePath !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(rawChromePath)) {
    throw new Error('Invalid chromePath: path must not contain ASCII control characters');
  }
  const trimmed = rawChromePath.trim();
  if (trimmed.length === 0) {
    throw new Error('Invalid chromePath: expected a non-empty Chrome executable path');
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmed)) {
    throw new Error(`Invalid chromePath: Windows device prefix path is not allowed ("${trimmed}")`);
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmed)) {
    throw new Error(`Invalid chromePath: Windows drive-relative path is not allowed ("${trimmed}")`);
  }
  return trimmed;
}

export interface ParsedReleaseCliArgs {
  readonly help: boolean;
  readonly json: boolean;
  readonly skipChecks: boolean;
  readonly noRepro: boolean;
  readonly noBudget: boolean;
  readonly precompress: boolean;
  readonly smoke: boolean;
  readonly skipMobile?: boolean;
  readonly maxMobileWebglPrograms?: number;
  readonly port: number;
  readonly subpath: string;
  readonly releaseDir?: string;
  readonly distDir?: string;
  readonly baselinePath?: string;
  readonly tag?: string;
  readonly fromRef?: string;
  readonly toRef?: string;
  readonly maxCommits?: number;
  readonly chromePath?: string;
}

export interface GateStepReport {
  readonly name: string;
  readonly ok: boolean;
  readonly skipped: boolean;
  readonly durationMs: number;
  readonly detail: string;
}

export interface ReleasePipelineReport {
  readonly ok: boolean;
  readonly projectRoot: string;
  readonly gates: readonly GateStepReport[];
  readonly reproReport: ReproVerificationReport | null;
  readonly packageResult: ReleasePackageResult | null;
  readonly budgetReport: BundleBudgetReport | null;
  readonly smokeReport: ReleaseVerificationReport | null;
  readonly errors: readonly string[];
}

export function discoverReleaseGateTestFiles(projectRoot: string): readonly string[] {
  const resolvedRoot = resolve(projectRoot);
  const testsDir = join(resolvedRoot, 'tests');
  const candidates: string[] = [];

  for (const coreTest of ['determinism.test.ts', 'architecture.test.ts']) {
    if (existsSync(join(testsDir, coreTest))) {
      candidates.push(`tests/${coreTest}`);
    }
  }

  if (existsSync(testsDir)) {
    const releaseTests = readdirSync(testsDir)
      .filter((name) => /^release-.*\.test\.ts$/.test(name))
      .sort(compareCodePoint);
    for (let i = 0; i < releaseTests.length; i += 1) {
      candidates.push(`tests/${releaseTests[i]!}`);
    }
  }

  return candidates;
}

function runNodeGate(
  projectRoot: string,
  name: string,
  scriptRelativePath: string,
  args: readonly string[],
  timeoutMs: number,
): GateStepReport {
  const scriptPath = join(resolve(projectRoot), scriptRelativePath);
  if (!existsSync(scriptPath)) {
    return {
      name,
      ok: false,
      skipped: false,
      durationMs: 0,
      detail: `Tool entrypoint not found: ${scriptPath}`,
    };
  }

  const startedAt = performance.now();
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: resolve(projectRoot),
    env: process.env,
    encoding: 'utf8',
    stdio: 'pipe',
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: MAX_SPAWN_BUFFER_BYTES,
  });
  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  const exitCode = res.error !== undefined ? 1 : (res.status ?? 1);
  const stderr = typeof res.stderr === 'string' ? res.stderr.trim() : '';
  const stdout = typeof res.stdout === 'string' ? res.stdout.trim() : '';
  const detail =
    exitCode === 0
      ? 'passed'
      : res.error?.message ?? (stderr.length > 0 ? stderr : stdout || `exit code ${exitCode}`);

  return {
    name,
    ok: exitCode === 0,
    skipped: false,
    durationMs,
    detail,
  };
}

export async function runReleasePipeline(
  projectRoot: string,
  args: ParsedReleaseCliArgs,
): Promise<ReleasePipelineReport> {
  const resolvedRoot = resolve(projectRoot);
  const gates: GateStepReport[] = [];
  const errors: string[] = [];

  if (args.noBudget && args.baselinePath !== undefined) {
    throw new Error('Cannot combine --no-budget with --baseline');
  }
  const skipMobile = args.skipMobile ?? false;
  const rawMaxMobileWebglPrograms = args.maxMobileWebglPrograms;
  if (
    rawMaxMobileWebglPrograms !== undefined &&
    (!Number.isSafeInteger(rawMaxMobileWebglPrograms) || rawMaxMobileWebglPrograms < 0)
  ) {
    throw new Error(
      `Invalid maxMobileWebglPrograms=${String(rawMaxMobileWebglPrograms)}: expected non-negative safe integer`,
    );
  }
  if (skipMobile && rawMaxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot combine --skip-mobile with --max-mobile-webgl-programs');
  }
  if (!args.smoke && rawMaxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot use --max-mobile-webgl-programs without --smoke');
  }
  if (!args.smoke && skipMobile) {
    throw new Error('Cannot use --skip-mobile without --smoke');
  }
  const validatedChromePath =
    args.chromePath !== undefined ? validateChromePath(args.chromePath) : undefined;
  const maxMobileWebglPrograms =
    rawMaxMobileWebglPrograms === undefined
      ? undefined
      : rawMaxMobileWebglPrograms === 0
        ? 0
        : rawMaxMobileWebglPrograms;

  // Validate and snapshot --baseline BEFORE Gate #1 / Gate #4 so:
  // (1) nonexistent/malformed baselines fail fast without running builds, and
  // (2) a same-slug baseline inside release/<slug>/build-info.json is preserved before Gate #4 wipes stageDir.
  let preloadedBaseline: PreloadedBaselineBuildInfo | undefined;
  if (!args.noBudget && args.baselinePath !== undefined) {
    const preloadStarted = performance.now();
    try {
      preloadedBaseline = readBaselineBuildInfo(args.baselinePath, resolvedRoot);
    } catch (err) {
      const preloadDuration = Math.max(0, Math.round(performance.now() - preloadStarted));
      const message = err instanceof Error ? err.message : String(err);
      gates.push({
        name: 'size-budget',
        ok: false,
        skipped: false,
        durationMs: preloadDuration,
        detail: message,
      });
      errors.push(`Size budget baseline failed: ${message}`);
      return {
        ok: false,
        projectRoot: resolvedRoot,
        gates,
        reproReport: null,
        packageResult: null,
        budgetReport: null,
        smokeReport: null,
        errors,
      };
    }
  }

  if (args.skipChecks) {
    gates.push({ name: 'typecheck', ok: true, skipped: true, durationMs: 0, detail: 'skipped' });
    gates.push({ name: 'tests', ok: true, skipped: true, durationMs: 0, detail: 'skipped' });
  } else {
    const tc = runNodeGate(
      resolvedRoot,
      'typecheck',
      join('node_modules', 'typescript', 'bin', 'tsc'),
      ['--noEmit'],
      120_000,
    );
    gates.push(tc);
    if (!tc.ok) {
      errors.push(`Typecheck failed: ${tc.detail}`);
      return {
        ok: false,
        projectRoot: resolvedRoot,
        gates,
        reproReport: null,
        packageResult: null,
        budgetReport: null,
        smokeReport: null,
        errors,
      };
    }

    const testFiles = discoverReleaseGateTestFiles(resolvedRoot);
    if (testFiles.length === 0) {
      const emptyGate: GateStepReport = {
        name: 'tests',
        ok: false,
        skipped: false,
        durationMs: 0,
        detail: 'No core/release test files found in tests/',
      };
      gates.push(emptyGate);
      errors.push(`Core/release tests failed: ${emptyGate.detail}`);
      return {
        ok: false,
        projectRoot: resolvedRoot,
        gates,
        reproReport: null,
        packageResult: null,
        budgetReport: null,
        smokeReport: null,
        errors,
      };
    }
    const vitestGate = runNodeGate(
      resolvedRoot,
      'tests',
      join('node_modules', 'vitest', 'vitest.mjs'),
      ['run', '--maxWorkers=2', ...testFiles],
      180_000,
    );
    gates.push(vitestGate);
    if (!vitestGate.ok) {
      errors.push(`Core/release tests failed: ${vitestGate.detail}`);
      return {
        ok: false,
        projectRoot: resolvedRoot,
        gates,
        reproReport: null,
        packageResult: null,
        budgetReport: null,
        smokeReport: null,
        errors,
      };
    }
  }

  const buildEnv: Record<string, string | undefined> | undefined =
    args.tag !== undefined ? { ASHTIDE_RELEASE_TAG: args.tag } : undefined;

  const buildGateName = args.noRepro ? 'build' : 'reproducible-build';
  const buildStarted = performance.now();
  const gzipBufferCache = args.precompress ? new Map<string, Uint8Array>() : undefined;
  let reproReport: ReproVerificationReport;
  try {
    reproReport = verifyReproducibleBuild(resolvedRoot, {
      runs: args.noRepro ? 1 : 2,
      ...(args.distDir !== undefined ? { outDir: args.distDir } : {}),
      ...(buildEnv !== undefined ? { env: buildEnv } : {}),
      ...(gzipBufferCache !== undefined
        ? {
            onGzipBuffer: (relativePath: string, sha256: string, gzipData: Uint8Array) => {
              if (isPrecompressiblePath(relativePath)) {
                gzipBufferCache.set(buildGzipCacheKey(relativePath, sha256), gzipData);
              }
            },
          }
        : {}),
    });
  } catch (err) {
    const buildDuration = Math.max(0, Math.round(performance.now() - buildStarted));
    const message = err instanceof Error ? err.message : String(err);
    gates.push({
      name: buildGateName,
      ok: false,
      skipped: false,
      durationMs: buildDuration,
      detail: message,
    });
    errors.push(`Build verification failed: ${message}`);
    return {
      ok: false,
      projectRoot: resolvedRoot,
      gates,
      reproReport: null,
      packageResult: null,
      budgetReport: null,
      smokeReport: null,
      errors,
    };
  }
  const buildDuration = Math.max(0, Math.round(performance.now() - buildStarted));
  gates.push({
    name: buildGateName,
    ok: reproReport.ok,
    skipped: false,
    durationMs: buildDuration,
    detail: reproReport.ok
      ? `${reproReport.runs}x clean build verified`
      : reproReport.errors.join('; '),
  });

  if (!reproReport.ok) {
    for (let i = 0; i < reproReport.errors.length; i += 1) {
      errors.push(reproReport.errors[i]!);
    }
    return {
      ok: false,
      projectRoot: resolvedRoot,
      gates,
      reproReport,
      packageResult: null,
      budgetReport: null,
      smokeReport: null,
      errors,
    };
  }

  const pkgStarted = performance.now();
  let packageResult: ReleasePackageResult;
  try {
    const firstBuild = reproReport.builds[0];
    const reuseGzipFrom =
      firstBuild !== undefined && firstBuild.inventory.length > 0
        ? buildGzipCacheFromInventory(firstBuild.inventory)
        : undefined;
    packageResult = assembleReleasePackage(resolvedRoot, {
      distDir: reproReport.outDir,
      ...(args.releaseDir !== undefined ? { releaseDir: args.releaseDir } : {}),
      identity: reproReport.identity,
      ...(reuseGzipFrom !== undefined ? { reuseGzipFrom } : {}),
      ...(gzipBufferCache !== undefined && gzipBufferCache.size > 0
        ? { reuseGzipBuffers: gzipBufferCache }
        : {}),
      ...(args.precompress ? { precompress: true } : {}),
      ...(args.fromRef !== undefined ? { fromRef: args.fromRef } : {}),
      ...(args.toRef !== undefined ? { toRef: args.toRef } : {}),
      ...(args.maxCommits !== undefined ? { maxCommits: args.maxCommits } : {}),
    });
  } catch (err) {
    const pkgDuration = Math.max(0, Math.round(performance.now() - pkgStarted));
    const message = err instanceof Error ? err.message : String(err);
    gates.push({
      name: 'package',
      ok: false,
      skipped: false,
      durationMs: pkgDuration,
      detail: message,
    });
    errors.push(`Package assembly failed: ${message}`);
    return {
      ok: false,
      projectRoot: resolvedRoot,
      gates,
      reproReport,
      packageResult: null,
      budgetReport: null,
      smokeReport: null,
      errors,
    };
  } finally {
    gzipBufferCache?.clear();
  }
  const pkgDuration = Math.max(0, Math.round(performance.now() - pkgStarted));
  const precompressSuffix =
    packageResult.precompressSummary.enabled
      ? `, +${packageResult.precompressSummary.sidecars.length} .gz/.br sidecars`
      : '';
  gates.push({
    name: 'package',
    ok: true,
    skipped: false,
    durationMs: pkgDuration,
    detail: `${packageResult.zipFileName} (${packageResult.zipBytes} B, ${packageResult.packageFileCount} files${precompressSuffix})`,
  });

  let budgetReport: BundleBudgetReport | null = null;
  if (args.noBudget) {
    gates.push({
      name: 'size-budget',
      ok: true,
      skipped: true,
      durationMs: 0,
      detail: 'skipped (--no-budget)',
    });
  } else {
    const budgetStarted = performance.now();
    try {
      const packagedInventory = packageResult.buildInfo.files.map((f) => ({
        relativePath: f.path,
        bytes: f.bytes,
        gzipBytes: f.gzipBytes,
        sha256: f.sha256,
      }));
      budgetReport = evaluateBundleBudget({
        distDir: reproReport.outDir,
        baseDir: resolvedRoot,
        ...(packagedInventory.length > 0 ? { inventory: packagedInventory } : {}),
        zipPath: packageResult.zipPath,
        zipBytes: packageResult.zipBytes,
        ...(args.precompress && packageResult.precompressSummary.sidecars.length > 0
          ? { limits: { maxZipBytes: DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES } }
          : {}),
        ...(preloadedBaseline !== undefined ? { preloadedBaseline } : {}),
      });
    } catch (err) {
      const budgetDuration = Math.max(0, Math.round(performance.now() - budgetStarted));
      const message = err instanceof Error ? err.message : String(err);
      gates.push({
        name: 'size-budget',
        ok: false,
        skipped: false,
        durationMs: budgetDuration,
        detail: message,
      });
      errors.push(`Size budget check failed: ${message}`);
      return {
        ok: false,
        projectRoot: resolvedRoot,
        gates,
        reproReport,
        packageResult,
        budgetReport: null,
        smokeReport: null,
        errors,
      };
    }
    const budgetDuration = Math.max(0, Math.round(performance.now() - budgetStarted));
    const baseSuffix =
      budgetReport.baseline !== null
        ? `, delta=${budgetReport.baseline.deltaTotalRawBytes >= 0 ? '+' : ''}${budgetReport.baseline.deltaTotalRawBytes} B raw / ${budgetReport.baseline.deltaTotalGzipBytes >= 0 ? '+' : ''}${budgetReport.baseline.deltaTotalGzipBytes} B gzip`
        : '';
    gates.push({
      name: 'size-budget',
      ok: budgetReport.ok,
      skipped: false,
      durationMs: budgetDuration,
      detail: budgetReport.ok
        ? `raw=${(budgetReport.totalRawBytes / 1024).toFixed(1)} KiB, gzip=${(budgetReport.totalGzipBytes / 1024).toFixed(1)} KiB, zip=${(packageResult.zipBytes / 1024).toFixed(1)} KiB${baseSuffix}`
        : `${budgetReport.violations.join('; ')}${baseSuffix}`,
    });
    if (!budgetReport.ok) {
      for (let i = 0; i < budgetReport.violations.length; i += 1) {
        errors.push(`Budget: ${budgetReport.violations[i]!}`);
      }
      return {
        ok: false,
        projectRoot: resolvedRoot,
        gates,
        reproReport,
        packageResult,
        budgetReport,
        smokeReport: null,
        errors,
      };
    }
  }

  let smokeReport: ReleaseVerificationReport | null = null;
  if (args.smoke) {
    const smokeStarted = performance.now();
    try {
      smokeReport = await verifyReleaseArtifact({
        zipPath: packageResult.zipPath,
        baseDir: resolvedRoot,
        port: args.port,
        subpath: args.subpath,
        skipBrowser: false,
        ...(skipMobile ? { skipMobile: true } : {}),
        ...(maxMobileWebglPrograms !== undefined ? { maxMobileWebglPrograms } : {}),
        ...(validatedChromePath !== undefined
          ? { chromePath: resolve(resolvedRoot, validatedChromePath) }
          : {}),
      });
    } catch (err) {
      const smokeDuration = Math.max(0, Math.round(performance.now() - smokeStarted));
      const message = err instanceof Error ? err.message : String(err);
      gates.push({
        name: 'browser-smoke',
        ok: false,
        skipped: false,
        durationMs: smokeDuration,
        detail: message,
      });
      errors.push(`Browser smoke failed: ${message}`);
      return {
        ok: false,
        projectRoot: resolvedRoot,
        gates,
        reproReport,
        packageResult,
        budgetReport,
        smokeReport: null,
        errors,
      };
    }
    const smokeDuration = Math.max(0, Math.round(performance.now() - smokeStarted));
    const verifiedRouteLabels = smokeReport.browserRoutes.map((r) => r.label).join(' + ');
    gates.push({
      name: 'browser-smoke',
      ok: smokeReport.ok,
      skipped: false,
      durationMs: smokeDuration,
      detail: smokeReport.ok
        ? `${verifiedRouteLabels.length > 0 ? verifiedRouteLabels : `root + ${args.subpath}`} verified in Chrome`
        : smokeReport.errors.join('; '),
    });
    if (!smokeReport.ok) {
      for (let i = 0; i < smokeReport.errors.length; i += 1) {
        errors.push(smokeReport.errors[i]!);
      }
    }
  } else {
    gates.push({
      name: 'browser-smoke',
      ok: true,
      skipped: true,
      durationMs: 0,
      detail: 'run with --smoke or "npm run release:verify"',
    });
  }

  return {
    ok: errors.length === 0,
    projectRoot: resolvedRoot,
    gates,
    reproReport,
    packageResult,
    budgetReport,
    smokeReport,
    errors,
  };
}

export function formatReleasePipelineUsage(): string {
  return [
    'Ashtide One-Command Reproducible Release Packager',
    '',
    'Usage:',
    '  node tools/release/cli.ts [options]',
    '',
    'Options:',
    '  --out-dir=<path>      Release output directory (default: release)',
    '  --dist-dir=<path>     Vite dist output directory (default: dist)',
    '  --tag=<tag>           Explicit release version tag override (sets ASHTIDE_RELEASE_TAG)',
    '  --from=<ref>          Git start ref for release notes (exclusive)',
    '  --to=<ref>            Git end ref for release notes (default: HEAD)',
    '  --max-commits=<N>     Max commits in release notes (1..500, default: 60)',
    '  --no-repro            Run single clean build instead of 2x reproducibility diff',
    '  --no-budget           Skip bundle & ZIP size budget gate (e.g. ASHTIDE_PHASER_MODE=full)',
    '  --baseline=<path>     Optional baseline build-info.json for size-budget delta report',
    '  --precompress         Emit deterministic .gz (L9) and Brotli .br (Q11) static sidecars',
    '  --skip-checks         Skip typecheck & unit test gates (for fast local packaging)',
    '  --smoke                           Also unzip and smoke-verify in real Headless Chrome',
    '  --skip-mobile                     Skip Android Pixel 7 mobile-subpath route during --smoke',
    `  --max-mobile-webgl-programs=<N>   Override mobile WebGL program ceiling during --smoke (default: ${DEFAULT_VERIFY_MAX_MOBILE_WEBGL_PROGRAMS})`,
    `  --port=<N>                        Port for --smoke Chrome verification (default: ${DEFAULT_VERIFY_PORT})`,
    `  --subpath=<path>                  Subpath for --smoke Chrome verification (default: ${DEFAULT_VERIFY_SUBPATH})`,
    '  --chrome-path=<path>              Explicit Chrome/Edge executable path for --smoke',
    '  --json                Emit full structured JSON report to stdout',
    '  --help, -h            Show this message',
  ].join('\n');
}

export function parseReleaseCliArgs(argv: readonly string[]): ParsedReleaseCliArgs {
  let help = false;
  let json = false;
  let skipChecks = false;
  let noRepro = false;
  let noBudget = false;
  let precompress = false;
  let smoke = false;
  let skipMobile = false;
  let maxMobileWebglPrograms: number | undefined;
  let port = DEFAULT_VERIFY_PORT;
  let subpath = DEFAULT_VERIFY_SUBPATH;
  let releaseDir: string | undefined;
  let distDir: string | undefined;
  let baselinePath: string | undefined;
  let tag: string | undefined;
  let fromRef: string | undefined;
  let toRef: string | undefined;
  let maxCommits: number | undefined;
  let chromePath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--skip-checks') {
      skipChecks = true;
      continue;
    }
    if (arg === '--no-repro') {
      noRepro = true;
      continue;
    }
    if (arg === '--no-budget') {
      noBudget = true;
      continue;
    }
    if (arg === '--precompress') {
      precompress = true;
      continue;
    }
    if (arg === '--smoke') {
      smoke = true;
      continue;
    }
    if (arg === '--skip-mobile') {
      skipMobile = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const rawValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = (): string => {
      if (rawValue === undefined) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (ASCII_CONTROL_CHAR_REGEX.test(rawValue)) {
        throw new Error(
          `Invalid value for flag ${flag}: must not contain ASCII control characters`,
        );
      }
      const trimmed = rawValue.trim();
      if (trimmed.length === 0) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (eqIdx < 0) {
        if (trimmed.startsWith('--') || trimmed === '-h') {
          throw new Error(`Missing value for flag ${flag} (got next flag "${trimmed}")`);
        }
        i += 1;
      }
      return trimmed;
    };

    switch (flag) {
      case '--out-dir':
        releaseDir = consumeValue();
        break;
      case '--dist-dir':
        distDir = consumeValue();
        break;
      case '--baseline':
        baselinePath = consumeValue();
        break;
      case '--tag': {
        const val = consumeValue();
        const normalized = normalizeReleaseTag(val);
        if (normalized === null) {
          throw new Error(`Invalid --tag="${val}"`);
        }
        tag = normalized;
        break;
      }
      case '--from':
        fromRef = validateGitRef(consumeValue(), 'from');
        break;
      case '--to':
        toRef = validateGitRef(consumeValue(), 'to');
        break;
      case '--max-commits': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(`Invalid --max-commits="${val}": expected positive integer`);
        }
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
          throw new Error(`Invalid --max-commits="${val}": expected integer in [1, 500]`);
        }
        maxCommits = parsed;
        break;
      }
      case '--port': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(`Invalid --port="${val}": expected integer in [1, 65535]`);
        }
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
          throw new Error(`Invalid --port="${val}": expected integer in [1, 65535]`);
        }
        port = parsed;
        break;
      }
      case '--subpath':
        subpath = normalizeVerifySubpath(consumeValue());
        break;
      case '--chrome-path':
        chromePath = validateChromePath(consumeValue());
        break;
      case '--max-mobile-webgl-programs': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(
            `Invalid --max-mobile-webgl-programs="${val}": expected non-negative safe integer`,
          );
        }
        const parsed = Number(val);
        if (!Number.isSafeInteger(parsed) || parsed < 0) {
          throw new Error(
            `Invalid --max-mobile-webgl-programs="${val}": expected non-negative safe integer`,
          );
        }
        maxMobileWebglPrograms = parsed;
        break;
      }
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (noBudget && baselinePath !== undefined) {
    throw new Error('Cannot combine --no-budget with --baseline');
  }
  if (skipMobile && maxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot combine --skip-mobile with --max-mobile-webgl-programs');
  }
  if (!smoke && maxMobileWebglPrograms !== undefined) {
    throw new Error('Cannot use --max-mobile-webgl-programs without --smoke');
  }
  if (!smoke && skipMobile) {
    throw new Error('Cannot use --skip-mobile without --smoke');
  }

  return {
    help,
    json,
    skipChecks,
    noRepro,
    noBudget,
    precompress,
    smoke,
    skipMobile,
    ...(maxMobileWebglPrograms !== undefined ? { maxMobileWebglPrograms } : {}),
    port,
    subpath,
    ...(releaseDir !== undefined ? { releaseDir } : {}),
    ...(distDir !== undefined ? { distDir } : {}),
    ...(baselinePath !== undefined ? { baselinePath } : {}),
    ...(tag !== undefined ? { tag } : {}),
    ...(fromRef !== undefined ? { fromRef } : {}),
    ...(toRef !== undefined ? { toRef } : {}),
    ...(maxCommits !== undefined ? { maxCommits } : {}),
    ...(chromePath !== undefined ? { chromePath } : {}),
  };
}

export function formatReleasePipelineReport(report: ReleasePipelineReport): string {
  const lines: string[] = [];
  lines.push(`[Ashtide Release] ${report.ok ? 'PASS' : 'FAIL'}`);
  for (let i = 0; i < report.gates.length; i += 1) {
    const gate = report.gates[i]!;
    const tag = gate.skipped ? 'SKIP' : gate.ok ? 'PASS' : 'FAIL';
    lines.push(`  [${tag}] ${gate.name} (${gate.durationMs}ms) - ${gate.detail}`);
  }
  if (report.packageResult !== null) {
    const pkg = report.packageResult;
    lines.push(`  version:     ${pkg.identity.versionTag}`);
    lines.push(`  unpackedDir: ${pkg.stageDir}`);
    lines.push(
      `  zipArchive:  ${pkg.zipPath} (${pkg.zipBytes} B / ${(pkg.zipBytes / 1024).toFixed(2)} KiB)`,
    );
    lines.push(`  zipSha256:   ${pkg.zipSha256}`);
  }
  if (report.budgetReport?.baseline != null) {
    const b = report.budgetReport.baseline;
    lines.push(`  baseline:    ${b.baselineVersionTag ?? b.baselinePath}`);
    lines.push(...formatBundleBaselineLines(b, '    '));
  }
  if (report.errors.length > 0) {
    lines.push(`  errors (${report.errors.length}):`);
    for (let i = 0; i < report.errors.length; i += 1) {
      lines.push(`    ! ${report.errors[i]!}`);
    }
  }
  return lines.join('\n');
}

export async function runReleaseCli(
  argv: readonly string[],
  projectRoot = process.cwd(),
): Promise<number> {
  const wantsJson = argv.includes('--json');
  let args: ParsedReleaseCliArgs;
  try {
    args = parseReleaseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (wantsJson) {
      console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
      return 1;
    }
    throw err;
  }
  if (args.help) {
    console.log(formatReleasePipelineUsage());
    return 0;
  }

  let report: ReleasePipelineReport;
  try {
    report = await runReleasePipeline(projectRoot, args);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (args.json) {
      console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2));
      return 1;
    }
    throw err;
  }
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const formatted = formatReleasePipelineReport(report);
    if (report.ok) {
      console.log(formatted);
    } else {
      console.error(formatted);
    }
  }

  return report.ok ? 0 : 1;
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
  runReleaseCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
      process.exitCode = 1;
    });
}
