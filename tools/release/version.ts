/// <reference path="./node-env.d.ts" />
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SEMVER_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const FULL_SHA_REGEX = /^[0-9a-f]{40}$/i;
const NON_NEGATIVE_INT_REGEX = /^\d+$/;
const RELEASE_TAG_REGEX = /^[A-Za-z0-9][A-Za-z0-9._+/-]{0,127}$/;
const WINDOWS_RESERVED_BASENAME_REGEX = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i;
const MAX_EPOCH_SEC = 8_640_000_000_000;
const MAX_ARTIFACT_SLUG_LENGTH = 128;

export interface GitBuildMetadata {
  readonly available: boolean;
  readonly commitSha: string;
  readonly shortSha: string;
  readonly commitEpochSec: number;
  readonly commitDateIso: string;
  readonly branch: string;
  readonly dirty: boolean;
  readonly commitCount: number;
}

export interface ResolveBuildIdentityOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly releaseTagOverride?: string;
}

export interface BuildIdentity {
  readonly packageVersion: string;
  readonly versionTag: string;
  readonly artifactSlug: string;
  readonly buildEpochSec: number;
  readonly buildDateIso: string;
  readonly sourceDateEpochUsed: boolean;
  readonly releaseTagUsed: boolean;
  readonly git: GitBuildMetadata;
}

export function readEnvCaseAware(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined {
  if (Object.hasOwn(env, key)) {
    return env[key];
  }
  if (process.platform === 'win32') {
    const upper = key.toUpperCase();
    for (const [candidateKey, candidateValue] of Object.entries(env)) {
      if (candidateKey.toUpperCase() === upper) {
        return candidateValue;
      }
    }
  }
  return undefined;
}

export function epochSecToIso(epochSec: number): string {
  if (!Number.isSafeInteger(epochSec) || epochSec < 0 || epochSec > MAX_EPOCH_SEC) {
    throw new Error(`Invalid epoch seconds value: ${String(epochSec)}`);
  }
  return new Date(epochSec * 1000).toISOString();
}

export function parseSourceDateEpoch(raw: string | undefined): number | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !NON_NEGATIVE_INT_REGEX.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_EPOCH_SEC) {
    return null;
  }
  return parsed;
}

export function readPackageVersion(projectRoot: string): string {
  const packageJsonPath = join(resolve(projectRoot), 'package.json');
  let rawText: string;
  try {
    rawText = readFileSync(packageJsonPath, 'utf8');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read package.json at ${packageJsonPath}: ${message}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse package.json at ${packageJsonPath}: ${message}`);
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    !('version' in parsed)
  ) {
    throw new Error(`package.json at ${packageJsonPath} is missing a "version" field`);
  }

  const rawVersion = (parsed as { readonly version?: unknown }).version;
  if (typeof rawVersion !== 'string') {
    throw new Error(`package.json at ${packageJsonPath} has a non-string "version" field`);
  }

  const version = rawVersion.trim();
  if (version.length === 0 || !SEMVER_REGEX.test(version)) {
    throw new Error(
      `Invalid semver version "${rawVersion}" in ${packageJsonPath} (expected e.g. "0.1.0")`,
    );
  }

  return version;
}

export function buildIsolatedGitEnv(
  envOverride?: Readonly<Record<string, string | undefined>>,
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.toUpperCase().startsWith('GIT_')) {
      merged[key] = value;
    }
  }

  if (envOverride !== undefined) {
    const isWindows = process.platform === 'win32';
    for (const [key, value] of Object.entries(envOverride)) {
      const upper = key.toUpperCase();
      if (isWindows) {
        for (const existingKey of Object.keys(merged)) {
          if (existingKey.toUpperCase() === upper) {
            delete merged[existingKey];
          }
        }
      }
      if (upper.startsWith('GIT_') || value === undefined) {
        delete merged[key];
      } else {
        merged[key] = value;
      }
    }
  }

  merged['GIT_OPTIONAL_LOCKS'] = '0';
  merged['GIT_TERMINAL_PROMPT'] = '0';
  return merged;
}

export function runIsolatedGit(
  projectRoot: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  preserveWhitespace = false,
): string | null {
  try {
    const res = spawnSync('git', ['-C', projectRoot, ...args], {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
      windowsHide: true,
      timeout: 5_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (res.error !== undefined || res.status !== 0 || typeof res.stdout !== 'string') {
      return null;
    }
    return preserveWhitespace ? res.stdout : res.stdout.trim();
  } catch {
    return null;
  }
}

export function readGitBuildMetadata(
  projectRoot: string,
  env?: Readonly<Record<string, string | undefined>>,
): GitBuildMetadata {
  const resolvedRoot = resolve(projectRoot);
  const gitEnv = buildIsolatedGitEnv(env);

  const fallback = (): GitBuildMetadata => ({
    available: false,
    commitSha: 'unknown',
    shortSha: 'nogit',
    commitEpochSec: 0,
    commitDateIso: epochSecToIso(0),
    branch: 'detached',
    dirty: false,
    commitCount: 0,
  });

  const insideWorkTree = runIsolatedGit(
    resolvedRoot,
    ['rev-parse', '--is-inside-work-tree'],
    gitEnv,
  );
  if (insideWorkTree !== 'true') {
    return fallback();
  }

  const rawHeadSha = runIsolatedGit(resolvedRoot, ['rev-parse', 'HEAD'], gitEnv);
  if (rawHeadSha === null || !FULL_SHA_REGEX.test(rawHeadSha)) {
    return fallback();
  }
  const commitSha = rawHeadSha.toLowerCase();
  const shortSha = commitSha.slice(0, 7);

  const rawEpoch = runIsolatedGit(resolvedRoot, ['show', '-s', '--format=%ct', 'HEAD'], gitEnv);
  const parsedGitEpoch = parseSourceDateEpoch(rawEpoch ?? undefined);
  const commitEpochSec = parsedGitEpoch ?? 0;
  const commitDateIso = epochSecToIso(commitEpochSec);

  const rawBranch = runIsolatedGit(resolvedRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], gitEnv);
  const branch =
    rawBranch !== null && rawBranch.length > 0 && rawBranch !== 'HEAD' ? rawBranch : 'detached';

  const rawStatus = runIsolatedGit(
    resolvedRoot,
    ['status', '--porcelain', '--untracked-files=normal'],
    gitEnv,
    true,
  );
  const dirty = rawStatus === null || rawStatus.trim().length > 0;

  const rawCount = runIsolatedGit(resolvedRoot, ['rev-list', '--count', 'HEAD'], gitEnv);
  const parsedCount =
    rawCount !== null && NON_NEGATIVE_INT_REGEX.test(rawCount) ? Number(rawCount) : 0;
  const commitCount = Number.isSafeInteger(parsedCount) && parsedCount >= 0 ? parsedCount : 0;

  return {
    available: true,
    commitSha,
    shortSha,
    commitEpochSec,
    commitDateIso,
    branch,
    dirty,
    commitCount,
  };
}

export function normalizeReleaseTag(rawTag: string | undefined): string | null {
  if (typeof rawTag !== 'string') {
    return null;
  }
  let normalized = rawTag.trim();
  if (normalized.length === 0) {
    return null;
  }
  if (normalized.startsWith('refs/tags/')) {
    normalized = normalized.slice('refs/tags/'.length);
  }
  if (/^\d/.test(normalized)) {
    normalized = `v${normalized}`;
  } else if (/^V\d/.test(normalized)) {
    normalized = `v${normalized.slice(1)}`;
  }

  if (
    !RELEASE_TAG_REGEX.test(normalized) ||
    normalized.includes('..') ||
    normalized.includes('//') ||
    normalized.endsWith('/') ||
    normalized.endsWith('.')
  ) {
    throw new Error(
      `Invalid release tag "${rawTag}": must match ${String(RELEASE_TAG_REGEX)} without path traversal or trailing separators`,
    );
  }

  return normalized;
}

export function toSafeArtifactSlug(versionTag: string, prefix = 'ashtide'): string {
  const safePrefix = prefix
    .trim()
    .replace(/\.{2,}/g, '-')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  const sanitizedTag = versionTag
    .trim()
    .replace(/\.{2,}/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');

  const finalTag = sanitizedTag.length > 0 ? sanitizedTag : 'unknown';
  let slug = (safePrefix.length > 0 ? `${safePrefix}-${finalTag}` : finalTag).replace(
    /^[._-]+/,
    '',
  );
  if (slug.length === 0) {
    slug = 'unknown';
  }
  if (WINDOWS_RESERVED_BASENAME_REGEX.test(slug)) {
    slug = `rel-${slug}`;
  }
  if (slug.length > MAX_ARTIFACT_SLUG_LENGTH) {
    slug = slug.slice(0, MAX_ARTIFACT_SLUG_LENGTH).replace(/[.-]+$/g, '');
  }
  if (slug.length === 0) {
    slug = 'unknown';
  }
  if (WINDOWS_RESERVED_BASENAME_REGEX.test(slug)) {
    slug = `rel-${slug}`.slice(0, MAX_ARTIFACT_SLUG_LENGTH).replace(/[.-]+$/g, '');
  }
  return slug;
}

export function resolveBuildIdentity(
  projectRoot: string,
  options: ResolveBuildIdentityOptions = {},
): BuildIdentity {
  const resolvedRoot = resolve(projectRoot);
  const configEnv = options.env ?? process.env;
  const packageVersion = readPackageVersion(resolvedRoot);
  const git = readGitBuildMetadata(resolvedRoot, configEnv);

  const sourceDateEpoch = parseSourceDateEpoch(readEnvCaseAware(configEnv, 'SOURCE_DATE_EPOCH'));
  const buildEpochSec = sourceDateEpoch ?? git.commitEpochSec;
  const buildDateIso = epochSecToIso(buildEpochSec);

  const rawExplicitTag =
    options.releaseTagOverride !== undefined
      ? options.releaseTagOverride
      : readEnvCaseAware(configEnv, 'ASHTIDE_RELEASE_TAG');
  const explicitTag = normalizeReleaseTag(rawExplicitTag);

  const defaultVersionTag = `v${packageVersion}+${git.shortSha}${git.dirty ? '-dirty' : ''}`;
  const versionTag = explicitTag ?? defaultVersionTag;
  const artifactSlug = toSafeArtifactSlug(versionTag);

  return {
    packageVersion,
    versionTag,
    artifactSlug,
    buildEpochSec,
    buildDateIso,
    sourceDateEpochUsed: sourceDateEpoch !== null,
    releaseTagUsed: explicitTag !== null,
    git,
  };
}
