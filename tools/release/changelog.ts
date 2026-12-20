/// <reference path="./node-env.d.ts" />
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inspectPathColonAndReservedDevice,
  WINDOWS_DEVICE_PREFIX_REGEX,
  WINDOWS_DRIVE_RELATIVE_REGEX,
} from './path-safety.ts';
import {
  buildIsolatedGitEnv,
  epochSecToIso,
  parseSourceDateEpoch,
  resolveBuildIdentity,
  runIsolatedGit,
  type BuildIdentity,
} from './version.ts';

const SAFE_GIT_REF_REGEX = /^[A-Za-z0-9_@][A-Za-z0-9._/+@^~-]*$/;
const CONVENTIONAL_HEADER_REGEX = /^([a-zA-Z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;
const DEFAULT_MAX_COMMITS = 60;

export type CommitCategoryId =
  | 'release'
  | 'core'
  | 'boss'
  | 'ashling'
  | 'cards'
  | 'visuals'
  | 'balance'
  | 'fixes'
  | 'other';

export interface CommitCategoryMeta {
  readonly id: CommitCategoryId;
  readonly title: string;
}

export const COMMIT_CATEGORIES: readonly CommitCategoryMeta[] = [
  { id: 'release', title: '构建、发布与交付' },
  { id: 'core', title: '核心玩法与机制' },
  { id: 'boss', title: '执潮者与首领' },
  { id: 'ashling', title: '灰者与敌人' },
  { id: 'cards', title: '强化卡与构筑' },
  { id: 'visuals', title: '视听表现、界面与手感' },
  { id: 'balance', title: '数值与系统平衡' },
  { id: 'fixes', title: '问题修复与回归验证' },
  { id: 'other', title: '其他改进' },
];

export interface GitCommitRecord {
  readonly sha: string;
  readonly shortSha: string;
  readonly epochSec: number;
  readonly dateIso: string;
  readonly subject: string;
  readonly category: CommitCategoryId;
}

export interface ReadGitCommitsOptions {
  readonly fromRef?: string;
  readonly toRef?: string;
  readonly maxCommits?: number;
  readonly includeMerges?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface GitCommitRangeResult {
  readonly available: boolean;
  readonly fromRef: string | null;
  readonly toRef: string;
  readonly includeMerges: boolean;
  readonly rangeLabel: string;
  readonly commits: readonly GitCommitRecord[];
}

export interface RenderReleaseNotesParams {
  readonly identity: BuildIdentity;
  readonly commitRange: GitCommitRangeResult;
  readonly artifactZipName?: string;
  readonly totalDistBytes?: number;
  readonly totalDistGzipBytes?: number;
  readonly distManifestSha256?: string;
}

export interface ParsedChangelogCliArgs {
  readonly help: boolean;
  readonly mode: 'release-notes' | 'changelog';
  readonly fromRef?: string;
  readonly toRef?: string;
  readonly maxCommits?: number;
  readonly includeMerges: boolean;
  readonly writePath?: string;
}

function isSafeGitRef(ref: string): boolean {
  return (
    ref.length > 0 &&
    !ref.startsWith('-') &&
    !ref.endsWith('.') &&
    !ref.endsWith('/') &&
    !ref.includes('..') &&
    !ref.includes('//') &&
    !ref.includes('@{') &&
    SAFE_GIT_REF_REGEX.test(ref)
  );
}

export function validateGitRef(ref: string, label: string): string {
  if (/[\x00-\x1f\x7f]/.test(ref)) {
    throw new Error(
      `Invalid git ${label} ref "${ref}": must not contain NUL or control characters`,
    );
  }
  const trimmed = ref.trim();
  if (!isSafeGitRef(trimmed)) {
    throw new Error(`Invalid git ${label} ref "${ref}"`);
  }
  return trimmed;
}

export function classifyCommit(subject: string): CommitCategoryId {
  const trimmed = subject.trim();
  const match = CONVENTIONAL_HEADER_REGEX.exec(trimmed);
  const rawType = match?.[1]?.toLowerCase() ?? '';
  const rawScopes = (match?.[2] ?? '')
    .toLowerCase()
    .split(/[,/|\s]+/)
    .filter((token) => token.length > 0);
  const lowerSubject = trimmed.toLowerCase();

  const hasScope = (candidates: readonly string[]): boolean =>
    rawScopes.some((scope) => candidates.includes(scope));

  if (hasScope(['release', 'build', 'ci', 'deploy', 'vite', 'packaging'])) {
    return 'release';
  }
  if (hasScope(['boss', 'bosses', 'climax'])) {
    return 'boss';
  }
  if (hasScope(['ashling', 'ashlings', 'enemy', 'enemies'])) {
    return 'ashling';
  }
  if (hasScope(['card', 'cards', 'synergy', 'upgrade'])) {
    return 'cards';
  }
  if (hasScope(['balance', 'tuning', 'economy', 'stats'])) {
    return 'balance';
  }
  if (
    hasScope([
      'render',
      'visual',
      'visuals',
      'audio',
      'sfx',
      'juice',
      'ui',
      'hud',
      'art',
      'showcase',
      'feel',
      'meta',
    ])
  ) {
    return 'visuals';
  }
  if (hasScope(['sim', 'core', 'gameplay', 'input', 'touch', 'combat'])) {
    return rawType === 'fix' ? 'fixes' : 'core';
  }
  if (hasScope(['test', 'tests', 'regression', 'playtest', 'qa'])) {
    return 'fixes';
  }
  if (hasScope(['docs'])) {
    return 'release';
  }

  if (rawType === 'build' || rawType === 'ci' || rawType === 'docs') {
    return 'release';
  }
  if (rawType === 'fix' || rawType === 'test') {
    return 'fixes';
  }
  if (rawType === 'perf') {
    return 'visuals';
  }
  if (rawType === 'feat') {
    if (lowerSubject.includes('boss') || lowerSubject.includes('执潮者')) {
      return 'boss';
    }
    if (lowerSubject.includes('card') || lowerSubject.includes('强化卡')) {
      return 'cards';
    }
    if (lowerSubject.includes('ashling') || lowerSubject.includes('灰者')) {
      return 'ashling';
    }
    return 'core';
  }

  return 'other';
}

export function parseGitLogOutput(raw: string): readonly GitCommitRecord[] {
  if (raw.trim().length === 0) {
    return [];
  }
  const records: GitCommitRecord[] = [];
  const rawEntries = raw.split('\x1e');
  for (let i = 0; i < rawEntries.length; i += 1) {
    const entry = rawEntries[i]!.trim();
    if (entry.length === 0) {
      continue;
    }
    const fields = entry.split('\x1f');
    const sha = (fields[0] ?? '').trim().toLowerCase();
    const rawEpoch = (fields[2] ?? '').trim();
    const subject = (fields[3] ?? '').trim();
    if (!/^[0-9a-f]{40}$/.test(sha) || subject.length === 0) {
      continue;
    }
    const shortSha = sha.slice(0, 7);
    const epochSec = parseSourceDateEpoch(rawEpoch) ?? 0;
    records.push({
      sha,
      shortSha,
      epochSec,
      dateIso: epochSecToIso(epochSec),
      subject,
      category: classifyCommit(subject),
    });
  }
  return records;
}

export function readGitCommits(
  projectRoot: string,
  options: ReadGitCommitsOptions = {},
): GitCommitRangeResult {
  const resolvedRoot = resolve(projectRoot);
  const explicitTo = options.toRef !== undefined;
  const toRef = explicitTo ? validateGitRef(options.toRef!, 'to') : 'HEAD';
  const explicitFrom =
    options.fromRef !== undefined ? validateGitRef(options.fromRef, 'from') : null;
  const maxCommits = options.maxCommits ?? DEFAULT_MAX_COMMITS;
  if (!Number.isInteger(maxCommits) || maxCommits < 1 || maxCommits > 500) {
    throw new Error(`Invalid maxCommits "${String(maxCommits)}": expected integer in [1, 500]`);
  }

  const includeMerges = options.includeMerges === true;
  const gitEnv = buildIsolatedGitEnv(options.env);
  const insideWorkTree = runIsolatedGit(
    resolvedRoot,
    ['rev-parse', '--is-inside-work-tree'],
    gitEnv,
  );
  if (insideWorkTree !== 'true') {
    return {
      available: false,
      fromRef: explicitFrom,
      toRef,
      includeMerges,
      rangeLabel: explicitFrom !== null ? `${explicitFrom}..${toRef}` : toRef,
      commits: [],
    };
  }

  const headExists = runIsolatedGit(resolvedRoot, ['rev-parse', '--verify', `${toRef}^{commit}`], gitEnv);
  if (headExists === null) {
    if (explicitTo) {
      throw new Error(`Failed to resolve git to-ref "${toRef}" in ${resolvedRoot}`);
    }
    return {
      available: false,
      fromRef: explicitFrom,
      toRef,
      includeMerges,
      rangeLabel: explicitFrom !== null ? `${explicitFrom}..${toRef}` : toRef,
      commits: [],
    };
  }

  let resolvedFrom = explicitFrom;
  if (resolvedFrom === null) {
    const latestTag = runIsolatedGit(
      resolvedRoot,
      ['describe', '--tags', '--abbrev=0', `${toRef}^`],
      gitEnv,
    );
    if (latestTag !== null && isSafeGitRef(latestTag)) {
      resolvedFrom = latestTag;
    }
  }

  const revSpec = resolvedFrom !== null ? `${resolvedFrom}..${toRef}` : toRef;
  const logArgs: string[] = [
    'log',
    '--abbrev=7',
    `--max-count=${maxCommits}`,
    '--format=%H%x1f%h%x1f%ct%x1f%s%x1e',
  ];
  if (!includeMerges) {
    logArgs.push('--no-merges');
  }
  logArgs.push(revSpec, '--');

  const rawLog = runIsolatedGit(resolvedRoot, logArgs, gitEnv, true);
  if (rawLog === null) {
    if (explicitFrom !== null) {
      throw new Error(`Failed to read git log for range "${revSpec}" in ${resolvedRoot}`);
    }
    return {
      available: false,
      fromRef: resolvedFrom,
      toRef,
      includeMerges,
      rangeLabel: revSpec,
      commits: [],
    };
  }

  const commits = parseGitLogOutput(rawLog);
  return {
    available: true,
    fromRef: resolvedFrom,
    toRef,
    includeMerges,
    rangeLabel:
      resolvedFrom !== null ? `${resolvedFrom}..${toRef}` : `最近 ${commits.length} 条提交 (${toRef})`,
    commits,
  };
}

function groupCommitsByCategory(
  commits: readonly GitCommitRecord[],
): ReadonlyMap<CommitCategoryId, readonly GitCommitRecord[]> {
  const grouped = new Map<CommitCategoryId, GitCommitRecord[]>();
  for (let i = 0; i < COMMIT_CATEGORIES.length; i += 1) {
    grouped.set(COMMIT_CATEGORIES[i]!.id, []);
  }
  for (let i = 0; i < commits.length; i += 1) {
    const commit = commits[i]!;
    const bucket = grouped.get(commit.category);
    if (bucket !== undefined) {
      bucket.push(commit);
    }
  }
  return grouped;
}

function formatKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KiB`;
}

export function renderReleaseNotesMarkdown(params: RenderReleaseNotesParams): string {
  const { identity, commitRange } = params;
  const buildDate = identity.buildDateIso.slice(0, 10);
  const lines: string[] = [];

  lines.push(`# 灰潮（Ashtide）试玩包发布说明 · ${identity.versionTag}`);
  lines.push('');
  lines.push(`- **版本号**：\`${identity.versionTag}\`（package.json \`${identity.packageVersion}\`）`);
  lines.push(
    `- **Git 指纹**：\`${identity.git.shortSha}\`（完整 SHA：\`${identity.git.commitSha}\`，分支 \`${identity.git.branch}\`，dirty=${String(identity.git.dirty)}）`,
  );
  lines.push(`- **构建时间戳（UTC）**：\`${identity.buildDateIso}\`（${buildDate}）`);
  const commitKindLabel = commitRange.includeMerges ? '含合并提交' : '非合并提交';
  lines.push(
    `- **变更统计范围**：${commitRange.rangeLabel}（共 ${commitRange.commits.length} 条${commitKindLabel}）`,
  );
  if (params.artifactZipName !== undefined) {
    lines.push(`- **交付归档**：\`${params.artifactZipName}\``);
  }
  if (params.totalDistBytes !== undefined && params.totalDistGzipBytes !== undefined) {
    lines.push(
      `- **前端产物体积**：原始 ${params.totalDistBytes} B（${formatKiB(params.totalDistBytes)}） / Gzip ${params.totalDistGzipBytes} B（${formatKiB(params.totalDistGzipBytes)}）`,
    );
  }
  if (params.distManifestSha256 !== undefined) {
    lines.push(`- **构建清单 SHA-256**：\`${params.distManifestSha256}\``);
  }
  lines.push('');
  lines.push('## 变更摘要');
  lines.push('');

  if (commitRange.commits.length === 0) {
    lines.push('- 当前提交范围无新增变更记录（或未检测到 Git 仓库历史）。');
    lines.push('');
  } else {
    const grouped = groupCommitsByCategory(commitRange.commits);
    for (let i = 0; i < COMMIT_CATEGORIES.length; i += 1) {
      const cat = COMMIT_CATEGORIES[i]!;
      const items = grouped.get(cat.id) ?? [];
      if (items.length === 0) {
        continue;
      }
      lines.push(`### ${cat.title}（${items.length}）`);
      lines.push('');
      for (let j = 0; j < items.length; j += 1) {
        const item = items[j]!;
        lines.push(`- \`${item.shortSha}\` ${item.subject}`);
      }
      lines.push('');
    }
  }

  lines.push('## 试玩与校验指引');
  lines.push('');
  lines.push('1. 解压后请通过任意本地 HTTP 静态服务器打开（请勿直接双击 `file://` 打开 ES Module）：');
  lines.push('   - Node：`npx serve . -l 16819`');
  lines.push('   - Python：`python -m http.server 16819 --bind 127.0.0.1`');
  lines.push('   - 随后在浏览器访问 `http://127.0.0.1:16819/`（同样支持任意子路径托管，如 itch.io / GitHub Pages）。');
  lines.push('2. 完整性校对：可核对包内 `CHECKSUMS.sha256` 与 `build-info.json`，页面 `<meta name="ashtide-version">` 与 `window.__ASHTIDE_BUILD__` 与之一一对应。');
  lines.push('3. 已知问题请先查阅包内 `KNOWN_ISSUES.md`；反馈问题时请附带 `window.__ASHTIDE_BUILD__.version` 与截图。');
  lines.push('');

  return `${lines.join('\n')}`;
}

export function renderChangelogMarkdown(params: {
  readonly identity: BuildIdentity;
  readonly commitRange: GitCommitRangeResult;
}): string {
  const { identity, commitRange } = params;
  const buildDate = identity.buildDateIso.slice(0, 10);
  const lines: string[] = [];

  lines.push('# 变更日志（CHANGELOG）');
  lines.push('');
  lines.push('> 本文件由 `tools/release/changelog.ts` 基于 Git 提交历史确定性生成。');
  lines.push('');
  lines.push(`## [${identity.versionTag}] - ${buildDate}`);
  lines.push('');
  lines.push(`- 范围：${commitRange.rangeLabel}（提交 \`${identity.git.shortSha}\`）`);
  lines.push('');

  if (commitRange.commits.length === 0) {
    lines.push('- 暂无提交记录。');
    lines.push('');
  } else {
    const grouped = groupCommitsByCategory(commitRange.commits);
    for (let i = 0; i < COMMIT_CATEGORIES.length; i += 1) {
      const cat = COMMIT_CATEGORIES[i]!;
      const items = grouped.get(cat.id) ?? [];
      if (items.length === 0) {
        continue;
      }
      lines.push(`### ${cat.title}`);
      lines.push('');
      for (let j = 0; j < items.length; j += 1) {
        const item = items[j]!;
        lines.push(`- \`${item.shortSha}\` ${item.subject}`);
      }
      lines.push('');
    }
  }

  return `${lines.join('\n')}`;
}

export function formatChangelogCliUsage(): string {
  return [
    'Ashtide Deterministic Changelog & Release Notes Generator',
    '',
    'Usage:',
    '  node tools/release/changelog.ts [options]',
    '',
    'Options:',
    '  --mode=release-notes|changelog  Output format (default: release-notes)',
    '  --from=<ref>                    Starting git ref (exclusive)',
    '  --to=<ref>                      Ending git ref (default: HEAD)',
    '  --max-commits=<N>               Max commits to include (1..500, default: 60)',
    '  --include-merges                Include merge commits',
    '  --write=<path>                  Write markdown output to file instead of stdout',
    '  --help, -h                      Show this message',
  ].join('\n');
}

export function parseChangelogCliArgs(argv: readonly string[]): ParsedChangelogCliArgs {
  let help = false;
  let mode: 'release-notes' | 'changelog' = 'release-notes';
  let fromRef: string | undefined;
  let toRef: string | undefined;
  let maxCommits: number | undefined;
  let includeMerges = false;
  let writePath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--include-merges') {
      includeMerges = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const rawValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = (): string => {
      if (rawValue !== undefined && /[\x00-\x1f\x7f]/.test(rawValue)) {
        throw new Error(
          `Invalid ${flag}${flag === '--write' ? ' path' : ' value'}: must not contain NUL or control characters`,
        );
      }
      const trimmed = rawValue?.trim() ?? '';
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
      case '--mode': {
        const val = consumeValue();
        if (val !== 'release-notes' && val !== 'changelog') {
          throw new Error(`Invalid --mode="${val}": expected "release-notes" or "changelog"`);
        }
        mode = val;
        break;
      }
      case '--from': {
        fromRef = validateGitRef(consumeValue(), 'from');
        break;
      }
      case '--to': {
        toRef = validateGitRef(consumeValue(), 'to');
        break;
      }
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
      case '--write': {
        writePath = consumeValue();
        break;
      }
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    help,
    mode,
    includeMerges,
    ...(fromRef !== undefined ? { fromRef } : {}),
    ...(toRef !== undefined ? { toRef } : {}),
    ...(maxCommits !== undefined ? { maxCommits } : {}),
    ...(writePath !== undefined ? { writePath } : {}),
  };
}

function isSameOrAncestorPath(ancestor: string, target: string): boolean {
  const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  const a = norm(resolve(ancestor));
  const t = norm(resolve(target));
  if (a === t) {
    return true;
  }
  const rel = relative(a, t);
  return (
    rel.length > 0 &&
    rel !== '..' &&
    !rel.startsWith('../') &&
    !rel.startsWith('..\\') &&
    !isAbsolute(rel)
  );
}

export function assertSafeChangelogWritePath(
  rawWritePath: string,
  ambientBaseDir?: string,
  platform: string = process.platform,
): string {
  if (/[\x00-\x1f\x7f]/.test(rawWritePath)) {
    throw new Error(
      `Invalid --write path "${rawWritePath}": path must not contain NUL or control characters`,
    );
  }
  const trimmed = rawWritePath.trim();
  if (trimmed.length === 0) {
    throw new Error('Invalid --write path: expected a non-empty file path');
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid --write path "${rawWritePath}": Windows device or verbatim path prefixes are not allowed`,
    );
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid --write path "${rawWritePath}": Windows drive-relative paths are not allowed`,
    );
  }
  if (
    trimmed.endsWith('/') ||
    trimmed.endsWith('\\') ||
    /(?:^|[\\/])\.\.?$/.test(trimmed)
  ) {
    throw new Error(
      `Invalid --write path "${rawWritePath}": path must refer to a file, not a directory`,
    );
  }

  let resolvedBase = resolve(process.cwd());
  if (ambientBaseDir !== undefined) {
    if (typeof ambientBaseDir !== 'string' || /[\x00-\x1f\x7f]/.test(ambientBaseDir)) {
      throw new Error(
        `Invalid baseDir "${String(ambientBaseDir)}": path must not contain NUL or control characters`,
      );
    }
    const trimmedBase = ambientBaseDir.trim();
    if (trimmedBase.length === 0) {
      throw new Error('Invalid baseDir: expected a non-empty directory path');
    }
    if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmedBase)) {
      throw new Error(
        `Invalid baseDir "${ambientBaseDir}": Windows device or verbatim path prefixes are not allowed`,
      );
    }
    if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmedBase)) {
      throw new Error(
        `Invalid baseDir "${ambientBaseDir}": Windows drive-relative paths are not allowed`,
      );
    }
    resolvedBase = resolve(trimmedBase);
  }
  const normalizedOut = resolve(resolvedBase, trimmed);
  const hazard = inspectPathColonAndReservedDevice(trimmed, normalizedOut, resolvedBase, platform);
  if (hazard === 'raw-colon') {
    throw new Error(
      `Invalid --write path "${rawWritePath}": colons / NTFS alternate data streams are not allowed`,
    );
  }
  if (hazard === 'raw-reserved') {
    throw new Error(
      `Invalid --write path "${rawWritePath}": path must not contain Windows reserved device names`,
    );
  }
  if (hazard === 'resolved-colon') {
    throw new Error(
      `Invalid --write path "${rawWritePath}": resolved path contains colons / NTFS alternate data streams`,
    );
  }
  if (hazard === 'resolved-reserved') {
    throw new Error(
      `Invalid --write path "${rawWritePath}": resolved path contains a Windows reserved device name`,
    );
  }
  const normKey = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (normKey(dirname(normalizedOut)) === normKey(normalizedOut)) {
    throw new Error(
      `Invalid --write path "${rawWritePath}": path must refer to a file, not a filesystem root`,
    );
  }

  try {
    const st = lstatSync(normalizedOut);
    if (st.isSymbolicLink() || !st.isFile()) {
      const kind = st.isSymbolicLink()
        ? 'symbolic link'
        : st.isDirectory()
          ? 'directory'
          : 'non-regular file';
      throw new Error(
        `Invalid --write path "${rawWritePath}": target is an existing ${kind}, expected a regular file path`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Invalid --write path')) {
      throw err;
    }
    const code = (err as { readonly code?: unknown } | null)?.code;
    if (code !== 'ENOENT') {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid --write path "${rawWritePath}": ${msg}`);
    }
  }

  // Walk upward through existing ancestors to block symlink/junction traversal and file-as-parent on Windows & POSIX
  const rawTmp = tmpdir();
  const sysTmp =
    isAbsolute(rawTmp) &&
    !WINDOWS_DEVICE_PREFIX_REGEX.test(rawTmp) &&
    !WINDOWS_DRIVE_RELATIVE_REGEX.test(rawTmp)
      ? resolve(rawTmp)
      : null;
  const cwdPath = resolve(process.cwd());
  let realCwd = cwdPath;
  try {
    realCwd = realpathSync(cwdPath);
  } catch {
    realCwd = cwdPath;
  }
  let realBase = resolvedBase;
  try {
    realBase = realpathSync(resolvedBase);
  } catch {
    realBase = resolvedBase;
  }
  const darwinSystemLinks =
    process.platform === 'darwin' ? new Set(['/tmp', '/var', '/etc']) : null;
  const isStrictDescendantOf = (base: string, candidate: string): boolean => {
    const b = normKey(resolve(base));
    const c = normKey(resolve(candidate));
    return b !== c && isSameOrAncestorPath(base, candidate);
  };
  const isAmbientSystemPrefix = (p: string): boolean => {
    if (darwinSystemLinks !== null && darwinSystemLinks.has(p)) {
      return true;
    }
    if (
      isSameOrAncestorPath(p, cwdPath) ||
      isSameOrAncestorPath(p, realCwd) ||
      isSameOrAncestorPath(p, resolvedBase) ||
      isSameOrAncestorPath(p, realBase)
    ) {
      return true;
    }
    if (
      sysTmp !== null &&
      isSameOrAncestorPath(p, sysTmp) &&
      !isStrictDescendantOf(cwdPath, p) &&
      !isStrictDescendantOf(realCwd, p) &&
      !isStrictDescendantOf(resolvedBase, p) &&
      !isStrictDescendantOf(realBase, p)
    ) {
      return true;
    }
    return false;
  };

  let probe = dirname(normalizedOut);
  while (true) {
    let st: ReturnType<typeof lstatSync> | null = null;
    try {
      st = lstatSync(probe);
    } catch (err) {
      const code = (err as { readonly code?: unknown } | null)?.code;
      if (code !== 'ENOENT') {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Invalid --write path "${rawWritePath}": ${msg}`);
      }
    }

    if (st !== null) {
      if (st.isSymbolicLink()) {
        if (!isAmbientSystemPrefix(probe)) {
          throw new Error(
            `Invalid --write path "${rawWritePath}": parent traverses symbolic link "${probe}"`,
          );
        }
      } else if (!st.isDirectory()) {
        throw new Error(
          `Invalid --write path "${rawWritePath}": parent path "${probe}" is not a directory`,
        );
      }
      if (isAmbientSystemPrefix(probe)) {
        break;
      }
    }

    const parent = dirname(probe);
    if (normKey(parent) === normKey(probe)) {
      break;
    }
    probe = parent;
  }

  return normalizedOut;
}

export function runChangelogCli(argv: readonly string[], projectRoot = process.cwd()): number {
  const args = parseChangelogCliArgs(argv);
  if (args.help) {
    console.log(formatChangelogCliUsage());
    return 0;
  }

  const resolvedRoot = resolve(projectRoot);
  const validatedOutPath =
    args.writePath !== undefined
      ? assertSafeChangelogWritePath(args.writePath, resolvedRoot)
      : undefined;

  const identity = resolveBuildIdentity(resolvedRoot);
  const commitRange = readGitCommits(resolvedRoot, {
    ...(args.fromRef !== undefined ? { fromRef: args.fromRef } : {}),
    ...(args.toRef !== undefined ? { toRef: args.toRef } : {}),
    ...(args.maxCommits !== undefined ? { maxCommits: args.maxCommits } : {}),
    includeMerges: args.includeMerges,
  });

  const markdown =
    args.mode === 'changelog'
      ? renderChangelogMarkdown({ identity, commitRange })
      : renderReleaseNotesMarkdown({ identity, commitRange });

  if (validatedOutPath !== undefined) {
    mkdirSync(dirname(validatedOutPath), { recursive: true });
    assertSafeChangelogWritePath(validatedOutPath, resolvedRoot);
    writeFileSync(validatedOutPath, markdown, 'utf8');
    console.log(
      `[Ashtide Changelog] Wrote ${validatedOutPath} (${commitRange.commits.length} commits)`,
    );
  } else {
    console.log(markdown);
  }

  return 0;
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
  try {
    process.exitCode = runChangelogCli(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exitCode = 1;
  }
}
