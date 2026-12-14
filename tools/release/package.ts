/// <reference path="./node-env.d.ts" />
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  readGitCommits,
  renderReleaseNotesMarkdown,
  type GitCommitRangeResult,
} from './changelog.ts';
import {
  hasWindowsReservedDeviceSegment,
  inspectPathColonAndReservedDevice,
  WINDOWS_DEVICE_PREFIX_REGEX,
  WINDOWS_DRIVE_RELATIVE_REGEX,
} from './path-safety.ts';
import {
  generatePrecompressedSidecars,
  stripSidecarBuffers,
  type GeneratedSidecar,
  type PrecompressedSidecarEntry,
  type PrecompressInputEntry,
  type PrecompressSummary,
} from './precompress.ts';
import {
  auditBuiltHtml,
  collectDirectoryInventory,
  compareCodePoint,
  computeInventoryManifestSha256,
  resolveOutDirSafe,
  validateHtmlIdentityMeta,
  type ArtifactEntry,
} from './repro.ts';
import {
  resolveBuildIdentity,
  type BuildIdentity,
} from './version.ts';
import { createDeterministicZip, normalizeZipEntryPath, readZipEntries } from './zip.ts';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;
const ASCII_CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

export const BUILD_INFO_SCHEMA_VERSION = 1;
export const CHECKSUMS_FILENAME = 'CHECKSUMS.sha256';
export const BUILD_INFO_FILENAME = 'build-info.json';
export const RELEASE_NOTES_FILENAME = 'RELEASE_NOTES.md';
export const KNOWN_ISSUES_FILENAME = 'KNOWN_ISSUES.md';
export const PLAYABLE_README_FILENAME = 'README.txt';

const CHECKSUM_LINE_REGEX = /^([0-9a-fA-F]{64})  (.+)$/;
const SAFE_ARTIFACT_SLUG_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WINDOWS_RESERVED_SLUG_REGEX = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\s*(?:\.|$))/i;
const CANONICAL_PACKAGE_METADATA_FILES = new Set<string>([
  BUILD_INFO_FILENAME,
  CHECKSUMS_FILENAME,
  RELEASE_NOTES_FILENAME,
  KNOWN_ISSUES_FILENAME,
  PLAYABLE_README_FILENAME,
]);
const RESERVED_PACKAGE_METADATA_FILES = new Set<string>([
  BUILD_INFO_FILENAME.toLowerCase(),
  CHECKSUMS_FILENAME.toLowerCase(),
  RELEASE_NOTES_FILENAME.toLowerCase(),
  KNOWN_ISSUES_FILENAME.toLowerCase(),
  PLAYABLE_README_FILENAME.toLowerCase(),
]);

export function isReservedPackageMetadataFile(relativePath: string): boolean {
  const topSegment = relativePath.split('/', 1)[0]?.toLowerCase() ?? '';
  return RESERVED_PACKAGE_METADATA_FILES.has(topSegment);
}

export function isCanonicalPackageMetadataFile(relativePath: string): boolean {
  return !relativePath.includes('/') && CANONICAL_PACKAGE_METADATA_FILES.has(relativePath);
}

export interface BuildInfoToolchain {
  readonly node: string;
  readonly vite: string;
}

export interface BuildInfoFileEntry {
  readonly path: string;
  readonly bytes: number;
  readonly gzipBytes: number;
  readonly sha256: string;
}

export interface BuildInfoDocument {
  readonly schemaVersion: 1;
  readonly name: string;
  readonly packageVersion: string;
  readonly versionTag: string;
  readonly artifactSlug: string;
  readonly buildEpochSec: number;
  readonly buildDateIso: string;
  readonly sourceDateEpochUsed: boolean;
  readonly releaseTagUsed: boolean;
  readonly git: BuildIdentity['git'];
  readonly toolchain: BuildInfoToolchain;
  readonly distManifestSha256: string;
  readonly distTotalBytes: number;
  readonly distTotalGzipBytes: number;
  readonly files: readonly BuildInfoFileEntry[];
  readonly precompressed?: readonly PrecompressedSidecarEntry[];
}

export interface ChecksumEntry {
  readonly relativePath: string;
  readonly sha256: string;
}

export interface ChecksumVerificationResult {
  readonly ok: boolean;
  readonly expectedCount: number;
  readonly verifiedCount: number;
  readonly missing: readonly string[];
  readonly extra: readonly string[];
  readonly mismatches: readonly {
    readonly relativePath: string;
    readonly expectedSha256: string;
    readonly actualSha256: string;
  }[];
  readonly errors: readonly string[];
}

export interface AssembleReleasePackageOptions {
  readonly distDir?: string;
  readonly releaseDir?: string;
  readonly identity?: BuildIdentity;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly releaseTagOverride?: string;
  readonly fromRef?: string;
  readonly toRef?: string;
  readonly maxCommits?: number;
  readonly includeMerges?: boolean;
  readonly compressionLevel?: number;
  readonly reuseGzipFrom?: ReadonlyMap<string, number>;
  readonly reuseGzipBuffers?: ReadonlyMap<string, Uint8Array>;
  readonly precompress?: boolean;
}

export interface ReleasePackageResult {
  readonly identity: BuildIdentity;
  readonly buildInfo: BuildInfoDocument;
  readonly commitRange: GitCommitRangeResult;
  readonly releaseDir: string;
  readonly stageDir: string;
  readonly zipPath: string;
  readonly zipFileName: string;
  readonly zipSha256Path: string;
  readonly zipBytes: number;
  readonly zipSha256: string;
  readonly packageFileCount: number;
  readonly checksumEntries: readonly ChecksumEntry[];
  readonly precompressSummary: PrecompressSummary;
}

function sha256Hex(data: Uint8Array | string): string {
  const hash = createHash('sha256');
  if (typeof data === 'string') {
    hash.update(data, 'utf8');
  } else {
    hash.update(data);
  }
  return hash.digest('hex');
}

function normalizeLf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function readInstalledViteVersion(projectRoot: string): string {
  const vitePkgPath = join(resolve(projectRoot), 'node_modules', 'vite', 'package.json');
  try {
    const raw = readFileSync(vitePkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { readonly version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Fall through to unknown
  }
  return 'unknown';
}

export function createBuildInfoDocument(params: {
  readonly projectRoot: string;
  readonly identity: BuildIdentity;
  readonly distInventory: readonly ArtifactEntry[];
  readonly toolchain?: BuildInfoToolchain;
  readonly precompressed?: readonly PrecompressedSidecarEntry[];
}): BuildInfoDocument {
  const sorted = [...params.distInventory].sort((a, b) =>
    compareCodePoint(a.relativePath, b.relativePath),
  );
  let totalBytes = 0;
  let totalGzipBytes = 0;
  const files: BuildInfoFileEntry[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i]!;
    totalBytes += entry.bytes;
    totalGzipBytes += entry.gzipBytes;
    files.push({
      path: entry.relativePath,
      bytes: entry.bytes,
      gzipBytes: entry.gzipBytes,
      sha256: entry.sha256,
    });
  }

  const toolchain = params.toolchain ?? {
    node: process.version,
    vite: readInstalledViteVersion(params.projectRoot),
  };

  const precompressedSorted =
    params.precompressed !== undefined && params.precompressed.length > 0
      ? [...params.precompressed].sort((a, b) => compareCodePoint(a.path, b.path))
      : undefined;

  return {
    schemaVersion: BUILD_INFO_SCHEMA_VERSION,
    name: 'ashtide',
    packageVersion: params.identity.packageVersion,
    versionTag: params.identity.versionTag,
    artifactSlug: params.identity.artifactSlug,
    buildEpochSec: params.identity.buildEpochSec,
    buildDateIso: params.identity.buildDateIso,
    sourceDateEpochUsed: params.identity.sourceDateEpochUsed,
    releaseTagUsed: params.identity.releaseTagUsed,
    git: params.identity.git,
    toolchain,
    distManifestSha256: computeInventoryManifestSha256(sorted),
    distTotalBytes: totalBytes,
    distTotalGzipBytes: totalGzipBytes,
    files,
    ...(precompressedSorted !== undefined ? { precompressed: precompressedSorted } : {}),
  };
}

function registerRelativePathAndCheckCaseCollisions(
  safePath: string,
  seenFiles: Set<string>,
  seenDirs: Map<string, string>,
  contextLabel: string,
): void {
  const foldKey = safePath.toLowerCase();
  const segments = safePath.split('/');
  let prefix = '';
  for (let i = 0; i < segments.length - 1; i += 1) {
    prefix = i === 0 ? segments[i]! : `${prefix}/${segments[i]!}`;
    const prefixKey = prefix.toLowerCase();
    if (seenFiles.has(prefixKey)) {
      throw new Error(`Path collides between file and directory in ${contextLabel}: "${safePath}"`);
    }
    const existingDir = seenDirs.get(prefixKey);
    if (existingDir !== undefined && existingDir !== prefix) {
      throw new Error(
        `Case-colliding directory path "${prefix}" conflicts with "${existingDir}" in ${contextLabel}`,
      );
    }
    seenDirs.set(prefixKey, prefix);
  }
  if (seenFiles.has(foldKey)) {
    throw new Error(`Duplicate or case-colliding path in ${contextLabel}: "${safePath}"`);
  }
  if (seenDirs.has(foldKey)) {
    throw new Error(`Path collides between file and directory in ${contextLabel}: "${safePath}"`);
  }
  seenFiles.add(foldKey);
}

export function formatChecksumsFile(entries: readonly ChecksumEntry[]): string {
  const validated: ChecksumEntry[] = [];
  const seenFiles = new Set<string>();
  const seenDirs = new Map<string, string>();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const safePath = normalizeZipEntryPath(entry.relativePath);
    if (typeof entry.sha256 !== 'string' || !SHA256_HEX_REGEX.test(entry.sha256)) {
      throw new Error(`Invalid SHA-256 hash in CHECKSUMS.sha256 entry for "${safePath}"`);
    }
    registerRelativePathAndCheckCaseCollisions(safePath, seenFiles, seenDirs, CHECKSUMS_FILENAME);
    validated.push({ relativePath: safePath, sha256: entry.sha256.toLowerCase() });
  }
  const sorted = validated.sort((a, b) => compareCodePoint(a.relativePath, b.relativePath));
  const lines = sorted.map((entry) => `${entry.sha256}  ${entry.relativePath}`);
  return `${lines.join('\n')}\n`;
}

export function parseChecksumsFile(content: string): readonly ChecksumEntry[] {
  const lines = normalizeLf(content).split('\n');
  const entries: ChecksumEntry[] = [];
  const seenFiles = new Set<string>();
  const seenDirs = new Map<string, string>();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim().length === 0) {
      continue;
    }
    const match = CHECKSUM_LINE_REGEX.exec(line);
    if (match === null || match[1] === undefined || match[2] === undefined) {
      throw new Error(`Invalid CHECKSUMS.sha256 line ${i + 1}: ${JSON.stringify(line)}`);
    }
    const sha256 = match[1].toLowerCase();
    const relativePath = match[2];
    let safePath: string;
    try {
      safePath = normalizeZipEntryPath(relativePath);
    } catch {
      throw new Error(`Unsafe path in CHECKSUMS.sha256 line ${i + 1}: "${relativePath}"`);
    }
    registerRelativePathAndCheckCaseCollisions(safePath, seenFiles, seenDirs, CHECKSUMS_FILENAME);
    entries.push({ relativePath: safePath, sha256 });
  }

  return entries;
}

export interface VerifyDirectoryChecksumsOptions {
  readonly retainBuffers?: boolean;
  readonly retainFilter?: (relativePath: string) => boolean;
}

export interface ChecksumVerificationWithInventoryResult {
  readonly result: ChecksumVerificationResult;
  readonly actualFiles: readonly ArtifactEntry[] | null;
  readonly fileContents?: ReadonlyMap<string, Uint8Array>;
}

export function verifyDirectoryChecksumsWithInventory(
  packageDir: string,
  checksumsFileName = CHECKSUMS_FILENAME,
  options: VerifyDirectoryChecksumsOptions = {},
  baseDir?: string,
): ChecksumVerificationWithInventoryResult {
  const emptyFail = (errorMsg: string): ChecksumVerificationWithInventoryResult => ({
    result: {
      ok: false,
      expectedCount: 0,
      verifiedCount: 0,
      missing: [],
      extra: [],
      mismatches: [],
      errors: [errorMsg],
    },
    actualFiles: null,
  });

  if (
    typeof checksumsFileName !== 'string' ||
    checksumsFileName.length === 0 ||
    checksumsFileName === '.' ||
    checksumsFileName === '..' ||
    checksumsFileName.includes('/') ||
    checksumsFileName.includes('\\') ||
    checksumsFileName.includes(':') ||
    /[\x00-\x1f\x7f]/.test(checksumsFileName) ||
    checksumsFileName.endsWith(' ') ||
    checksumsFileName.endsWith('.') ||
    hasWindowsReservedDeviceSegment(checksumsFileName)
  ) {
    return emptyFail(`Invalid checksum manifest filename: ${JSON.stringify(checksumsFileName)}`);
  }

  if (typeof packageDir !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(packageDir)) {
    return emptyFail(`Invalid package directory path: ${JSON.stringify(packageDir)}`);
  }
  const trimmedPackageDir = packageDir.trim();
  if (
    trimmedPackageDir.length === 0 ||
    WINDOWS_DEVICE_PREFIX_REGEX.test(trimmedPackageDir) ||
    WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmedPackageDir)
  ) {
    return emptyFail(`Invalid package directory path: ${JSON.stringify(packageDir)}`);
  }

  let resolvedBaseDir = resolve(process.cwd());
  if (baseDir !== undefined) {
    if (typeof baseDir !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(baseDir)) {
      return emptyFail('Invalid baseDir: path must not contain ASCII control characters');
    }
    const trimmedBaseDir = baseDir.trim();
    if (trimmedBaseDir.length === 0) {
      return emptyFail('Invalid baseDir: expected non-empty path');
    }
    resolvedBaseDir = resolve(trimmedBaseDir);
  }

  const resolvedDir = resolve(resolvedBaseDir, trimmedPackageDir);
  const dirHazard = inspectPathColonAndReservedDevice(
    trimmedPackageDir,
    resolvedDir,
    resolvedBaseDir,
  );
  if (dirHazard !== null) {
    return emptyFail(
      `Invalid package directory path (${dirHazard}): ${JSON.stringify(packageDir)}`,
    );
  }
  let dirStat: ReturnType<typeof lstatSync>;
  try {
    dirStat = lstatSync(resolvedDir);
  } catch {
    return emptyFail(`Package directory does not exist or is not a directory: ${resolvedDir}`);
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return emptyFail(
      `Package directory must be a real directory (not a symlink or file): ${resolvedDir}`,
    );
  }
  const realDir = realpathSync(resolvedDir);
  const checksumPath = join(realDir, checksumsFileName);
  const errors: string[] = [];

  // Enforce exact filename casing across case-insensitive Windows NTFS and POSIX
  const rootEntries = readdirSync(realDir);
  if (!rootEntries.includes(checksumsFileName)) {
    return emptyFail(`Missing checksum manifest: ${checksumPath}`);
  }

  let checksumStat: ReturnType<typeof lstatSync>;
  try {
    checksumStat = lstatSync(checksumPath);
  } catch {
    return emptyFail(`Missing checksum manifest: ${checksumPath}`);
  }
  if (
    checksumStat.isSymbolicLink() ||
    !checksumStat.isFile() ||
    !isInsideStrict(realDir, realpathSync(checksumPath))
  ) {
    return emptyFail(`Unsafe symlink or non-regular checksum manifest: ${checksumPath}`);
  }

  let expectedEntries: readonly ChecksumEntry[];
  try {
    expectedEntries = parseChecksumsFile(readFileSync(checksumPath, 'utf8'));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return emptyFail(message);
  }

  const retainFilter = options.retainFilter;
  const shouldRetainAny = options.retainBuffers === true || retainFilter !== undefined;
  const retainedBuffers = shouldRetainAny ? new Map<string, Uint8Array>() : undefined;
  const fullInventory = collectDirectoryInventory(realDir, {
    computeGzip: false,
    ...(retainedBuffers !== undefined
      ? {
          onFileContent: (relativePath: string, content: Uint8Array) => {
            if (options.retainBuffers === true || (retainFilter !== undefined && retainFilter(relativePath))) {
              retainedBuffers.set(relativePath, content);
            }
          },
        }
      : {}),
    onUnsupportedEntry: (relativePath, kind) => {
      errors.push(`Forbidden ${kind} entry in package directory: ${relativePath}`);
    },
  });
  const actualInventory = fullInventory.filter(
    (entry) => entry.relativePath !== checksumsFileName,
  );
  const actualMap = new Map<string, ArtifactEntry>();
  for (let i = 0; i < actualInventory.length; i += 1) {
    const entry = actualInventory[i]!;
    actualMap.set(entry.relativePath, entry);
  }

  const expectedMap = new Map<string, string>();
  for (let i = 0; i < expectedEntries.length; i += 1) {
    const entry = expectedEntries[i]!;
    expectedMap.set(entry.relativePath, entry.sha256);
  }

  const missing: string[] = [];
  const extra: string[] = [];
  const mismatches: {
    readonly relativePath: string;
    readonly expectedSha256: string;
    readonly actualSha256: string;
  }[] = [];
  let verifiedCount = 0;

  const expectedPaths = [...expectedMap.keys()].sort(compareCodePoint);
  for (let i = 0; i < expectedPaths.length; i += 1) {
    const relPath = expectedPaths[i]!;
    const expectedHash = expectedMap.get(relPath)!;
    const actual = actualMap.get(relPath);
    if (actual === undefined) {
      missing.push(relPath);
      errors.push(`Missing file listed in ${checksumsFileName}: ${relPath}`);
      continue;
    }
    if (actual.sha256 !== expectedHash) {
      mismatches.push({
        relativePath: relPath,
        expectedSha256: expectedHash,
        actualSha256: actual.sha256,
      });
      errors.push(
        `SHA-256 mismatch for ${relPath}: expected ${expectedHash}, got ${actual.sha256}`,
      );
      continue;
    }
    verifiedCount += 1;
  }

  const actualPaths = [...actualMap.keys()].sort(compareCodePoint);
  for (let i = 0; i < actualPaths.length; i += 1) {
    const relPath = actualPaths[i]!;
    if (!expectedMap.has(relPath)) {
      extra.push(relPath);
      errors.push(`Unexpected unlisted file not present in ${checksumsFileName}: ${relPath}`);
    }
  }

  if (expectedEntries.length === 0) {
    errors.push(`${checksumsFileName} contains zero file entries`);
  }

  const ok =
    errors.length === 0 &&
    missing.length === 0 &&
    extra.length === 0 &&
    mismatches.length === 0 &&
    expectedEntries.length > 0 &&
    verifiedCount === expectedEntries.length;

  return {
    result: {
      ok,
      expectedCount: expectedEntries.length,
      verifiedCount,
      missing,
      extra,
      mismatches,
      errors,
    },
    actualFiles: fullInventory,
    ...(retainedBuffers !== undefined ? { fileContents: retainedBuffers } : {}),
  };
}

export function verifyDirectoryChecksums(
  packageDir: string,
  checksumsFileName = CHECKSUMS_FILENAME,
  baseDir?: string,
): ChecksumVerificationResult {
  return verifyDirectoryChecksumsWithInventory(packageDir, checksumsFileName, {}, baseDir).result;
}

export function renderPlayableReadme(
  identity: BuildIdentity,
  zipFileName: string,
): string {
  return [
    '============================================================',
    `  灰潮 · ASHTIDE  可交付试玩包 (${identity.versionTag})`,
    '============================================================',
    '',
    `版本标识 (Version):   ${identity.versionTag}`,
    `提交指纹 (Commit):    ${identity.git.shortSha} (${identity.git.commitSha})`,
    `构建时间 (UTC):       ${identity.buildDateIso}`,
    `归档文件 (Archive):   ${zipFileName}`,
    '',
    '------------------------------------------------------------',
    '一、快速本地试玩（请使用本地静态 HTTP 服务，勿直接双击 file://）',
    '------------------------------------------------------------',
    '由于浏览器安全策略禁止 file:// 协议直接加载 ES Module，请在解压后的目录中',
    '任选以下一条命令启动本地静态服务：',
    '',
    '  方式 1 (Node.js):',
    '    npx serve . -l 16819',
    '',
    '  方式 2 (Python 3):',
    '    python -m http.server 16819 --bind 127.0.0.1',
    '',
    '  方式 3 (任意静态托管 / itch.io / GitHub Pages):',
    '    本试玩包全部资源均采用相对路径 (./assets/...)，可直接上传 .zip 至 itch.io',
    '    HTML5 项目，或部署在任意网站子路径（例如 /ashtide-playtest/）下运行。',
    '',
    '启动后使用现代浏览器（Chrome / Edge / Safari / Firefox）打开：',
    '    http://127.0.0.1:16819/',
    '',
    '------------------------------------------------------------',
    '二、基础操作说明',
    '------------------------------------------------------------',
    '  - 鼠标 / 触屏瞄准并按住开火（桌面支持左键开火、滚轮/按键调节节流与散热）',
    '  - 空格键 (Space)：手动散热 / 释放充能',
    '  - 升级选卡：点击或按键选择强化卡',
    '  - 快捷键：M 静音、K 开关震屏、F 开关闪光、R 重开',
    '',
    '------------------------------------------------------------',
    '三、包内文件清单与校验',
    '------------------------------------------------------------',
    '  - index.html          游戏入口（含 ashtide-* meta 与 window.__ASHTIDE_BUILD__）',
    '  - assets/             编译后的静态前端资源',
    '  - build-info.json     机器可读版本、Git 指纹与资源哈希清单',
    '  - CHECKSUMS.sha256    全包文件 SHA-256 完整性校验清单',
    '  - RELEASE_NOTES.md    本次交付版本的中文变更说明',
    '  - KNOWN_ISSUES.md     当前已知问题、影响范围与规避建议',
    '',
    '反馈问题时，请在浏览器控制台输入 window.__ASHTIDE_BUILD__ 并附带版本号与截图。',
    '',
  ].join('\n');
}

function isInsideStrict(parentDir: string, candidatePath: string): boolean {
  const rel = relative(parentDir, candidatePath);
  return (
    rel.length > 0 &&
    rel !== '..' &&
    !rel.startsWith('../') &&
    !rel.startsWith('..\\') &&
    !isAbsolute(rel)
  );
}

function assertWritableRegularFilePath(filePath: string): void {
  try {
    const st = lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing to overwrite symlink or non-regular file: ${filePath}`);
    }
  } catch (err) {
    const code =
      err !== null && typeof err === 'object' && 'code' in err
        ? (err as { readonly code?: unknown }).code
        : undefined;
    if (code !== 'ENOENT') {
      throw err;
    }
  }
}

export function resolveKnownIssuesContent(projectRoot: string, identity: BuildIdentity): string {
  const resolvedRoot = resolve(projectRoot);
  const docsKnownIssuesPath = join(resolvedRoot, 'docs', KNOWN_ISSUES_FILENAME);
  if (existsSync(docsKnownIssuesPath)) {
    const stat = lstatSync(docsKnownIssuesPath);
    if (
      !stat.isSymbolicLink() &&
      stat.isFile() &&
      isInsideStrict(realpathSync(resolvedRoot), realpathSync(docsKnownIssuesPath))
    ) {
      const content = normalizeLf(readFileSync(docsKnownIssuesPath, 'utf8'));
      return content.endsWith('\n') ? content : `${content}\n`;
    }
  }

  return [
    `# 灰潮（Ashtide）已知问题清单（${identity.versionTag}）`,
    '',
    `> 生成基准提交：\`${identity.git.shortSha}\`（构建时间 \`${identity.buildDateIso}\`）`,
    '',
    '## 1. 运行环境注意事项',
    '',
    '- **禁止直接通过 `file://` 双击打开 `index.html`**：ES Module 在 `file://` 下会被浏览器 CORS 策略拦截；请通过本地静态 HTTP 服务（如 `npx serve . -l 16819` 或 `python -m http.server 16819`）或静态托管平台打开。',
    '- **浏览器音频首次手势解锁**：受现代浏览器自动播放策略限制，程序化 Web Audio 音效在玩家首次点击或按键后自动解锁生效。',
    '',
    '## 2. 上游基线已知回归项（与本发布构建无关）',
    '',
    '- `tests/regression/fixed-bugs.test.ts:1432`：上游 `main@00d4db5` 合入执潮者接战线调整后，旧断言常量 `BOSS_ENGAGE_Y (148)` 尚未同步为动态 `getBossEngageY (152)`（归属：`dev-boss` / `dev-qa`）。',
    '- `tests/balance-sim.test.ts`：上游基线存在 12 项平衡模拟断言漂移及 90s 超时项（归属：`dev-balance` / `dev-sys`）。',
    '',
    '更多完整问题追踪与更新请查阅仓库 `docs/KNOWN_ISSUES.md`。',
    '',
  ].join('\n');
}

export function assembleReleasePackage(
  projectRoot: string,
  options: AssembleReleasePackageOptions = {},
): ReleasePackageResult {
  const resolvedRoot = resolve(projectRoot);
  const resolvedDistDir = resolveOutDirSafe(resolvedRoot, options.distDir ?? 'dist');
  const resolvedReleaseDir = resolveOutDirSafe(resolvedRoot, options.releaseDir ?? 'release');

  if (!existsSync(resolvedDistDir) || !statSync(resolvedDistDir).isDirectory()) {
    throw new Error(`Built dist directory not found: ${resolvedDistDir}`);
  }

  const htmlAuditErrors = auditBuiltHtml(resolvedDistDir);
  if (htmlAuditErrors.length > 0) {
    throw new Error(
      `Refusing to package dist with HTML portability/audit errors:\n  - ${htmlAuditErrors.join('\n  - ')}`,
    );
  }

  const unsupportedDistEntries: string[] = [];
  const distBufferMap = options.precompress === true ? new Map<string, Uint8Array>() : null;
  // When precompress is enabled without a pre-computed reuseGzipFrom cache, skip computing L9 gzip
  // during collectDirectoryInventory so generatePrecompressedSidecars computes L9 gzip in a single pass.
  const deferGzipToPrecompress =
    options.precompress === true && options.reuseGzipFrom === undefined;
  let distInventory: readonly ArtifactEntry[] = collectDirectoryInventory(resolvedDistDir, {
    computeGzip: !deferGzipToPrecompress,
    ...(options.reuseGzipFrom !== undefined ? { reuseGzipFrom: options.reuseGzipFrom } : {}),
    ...(distBufferMap !== null
      ? {
          onFileContent: (relativePath: string, content: Uint8Array) => {
            distBufferMap.set(relativePath, content);
          },
        }
      : {}),
    onUnsupportedEntry: (relativePath, kind) => {
      unsupportedDistEntries.push(`${kind}: ${relativePath}`);
    },
  });
  if (unsupportedDistEntries.length > 0) {
    throw new Error(
      `Refusing to package dist containing symlinks or special files: ${unsupportedDistEntries.join(', ')}`,
    );
  }
  if (distInventory.length === 0) {
    throw new Error(`Built dist directory contains zero files: ${resolvedDistDir}`);
  }
  if (
    options.compressionLevel !== undefined &&
    (!Number.isInteger(options.compressionLevel) ||
      options.compressionLevel < 0 ||
      options.compressionLevel > 9)
  ) {
    throw new Error(
      `Invalid ZIP compressionLevel: ${String(options.compressionLevel)} (expected 0..9)`,
    );
  }

  const distLowerSet = new Set<string>();
  const distSeenDirs = new Map<string, string>();
  for (let i = 0; i < distInventory.length; i += 1) {
    const entry = distInventory[i]!;
    const safeRel = normalizeZipEntryPath(entry.relativePath);
    if (isReservedPackageMetadataFile(safeRel)) {
      throw new Error(
        `Built dist artifact "${safeRel}" collides with reserved release metadata file`,
      );
    }
    registerRelativePathAndCheckCaseCollisions(safeRel, distLowerSet, distSeenDirs, 'dist');
  }
  // Reject pre-existing .br/.gz sidecars paired with a dist source artifact OR reserved root metadata file
  // even when --precompress is off, so unverified sidecars cannot be smuggled into build-info.json files[].
  for (let i = 0; i < distInventory.length; i += 1) {
    const rel = distInventory[i]!.relativePath;
    const lower = rel.toLowerCase();
    if (lower.endsWith('.br') || lower.endsWith('.gz')) {
      const stemLower = lower.slice(0, -3);
      if (
        stemLower.length > 0 &&
        (distLowerSet.has(stemLower) || isReservedPackageMetadataFile(stemLower))
      ) {
        throw new Error(
          `Built dist contains pre-existing sidecar "${rel}" matching source or reserved metadata file; remove it and use --precompress instead`,
        );
      }
    }
  }

  const identity =
    options.identity ??
    resolveBuildIdentity(resolvedRoot, {
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.releaseTagOverride !== undefined
        ? { releaseTagOverride: options.releaseTagOverride }
        : {}),
    });

  const slug = identity.artifactSlug;
  if (!Number.isFinite(identity.buildEpochSec)) {
    throw new Error(`Invalid ZIP mtime epoch seconds: ${String(identity.buildEpochSec)}`);
  }
  if (
    !SAFE_ARTIFACT_SLUG_REGEX.test(slug) ||
    slug.includes('..') ||
    slug.endsWith('.') ||
    WINDOWS_RESERVED_SLUG_REGEX.test(slug)
  ) {
    throw new Error(`Unsafe artifactSlug "${slug}" in release build identity`);
  }

  const stageDir = resolveOutDirSafe(resolvedRoot, join(resolvedReleaseDir, slug));
  const normKey = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (
    !isInsideStrict(resolvedReleaseDir, stageDir) ||
    normKey(dirname(stageDir)) !== normKey(resolvedReleaseDir)
  ) {
    throw new Error(
      `Release stage directory "${stageDir}" escapes releaseDir "${resolvedReleaseDir}"`,
    );
  }
  const resolveCanonicalCandidate = (targetPath: string): string => {
    if (existsSync(targetPath)) {
      return realpathSync(targetPath);
    }
    const tail: string[] = [];
    let cur = targetPath;
    while (!existsSync(cur)) {
      const parent = dirname(cur);
      const seg = relative(parent, cur);
      if (seg.length > 0 && seg !== '.') {
        tail.push(seg);
      }
      if (normKey(parent) === normKey(cur)) {
        return targetPath;
      }
      cur = parent;
    }
    return resolve(realpathSync(cur), ...tail.reverse());
  };
  const realDistDir = realpathSync(resolvedDistDir);
  const realStageDir = resolveCanonicalCandidate(stageDir);
  const pathsOverlap = (a: string, b: string): boolean =>
    normKey(a) === normKey(b) || isInsideStrict(a, b) || isInsideStrict(b, a);
  if (pathsOverlap(stageDir, resolvedDistDir) || pathsOverlap(realStageDir, realDistDir)) {
    throw new Error(
      `Release stage directory "${stageDir}" must not overlap dist directory "${resolvedDistDir}"`,
    );
  }
  const zipFileName = `${slug}-playable.zip`;
  const zipPath = resolve(resolvedReleaseDir, zipFileName);
  const zipSha256Path = resolve(resolvedReleaseDir, `${zipFileName}.sha256`);
  if (
    normKey(dirname(zipPath)) !== normKey(resolvedReleaseDir) ||
    normKey(dirname(zipSha256Path)) !== normKey(resolvedReleaseDir)
  ) {
    throw new Error(`Release archive path escapes releaseDir "${resolvedReleaseDir}"`);
  }
  assertWritableRegularFilePath(zipPath);
  assertWritableRegularFilePath(zipSha256Path);

  // Verify built index.html identity metadata matches the resolved release identity before touching stageDir
  const htmlIdentityErrors = validateHtmlIdentityMeta(resolvedDistDir, {
    versionTag: identity.versionTag,
    shortSha: identity.git.shortSha,
    buildDateIso: identity.buildDateIso,
  });
  if (htmlIdentityErrors.length > 0) {
    throw new Error(
      `Refusing to package dist whose index.html identity metadata mismatches release identity:\n  - ${htmlIdentityErrors.join('\n  - ')}`,
    );
  }

  let generatedSidecars: readonly GeneratedSidecar[] = [];
  let precompressSummary: PrecompressSummary = {
    enabled: false,
    sidecars: [],
    totalGzipSidecarBytes: 0,
    totalBrotliSidecarBytes: 0,
    skippedCount: 0,
  };

  if (options.precompress === true && distBufferMap !== null) {
    const preInputs: PrecompressInputEntry[] = [];
    for (let i = 0; i < distInventory.length; i += 1) {
      const entry = distInventory[i]!;
      const rawBytes = distBufferMap.get(entry.relativePath);
      if (rawBytes === undefined) {
        throw new Error(`Missing buffered dist content for precompression: "${entry.relativePath}"`);
      }
      preInputs.push({ relativePath: entry.relativePath, data: rawBytes, sha256: entry.sha256 });
    }
    const generated = generatePrecompressedSidecars(preInputs, {
      ...(options.reuseGzipBuffers !== undefined
        ? { reuseGzipBuffers: options.reuseGzipBuffers }
        : {}),
    });
    for (let i = 0; i < generated.sidecars.length; i += 1) {
      const sidecar = generated.sidecars[i]!;
      if (isReservedPackageMetadataFile(sidecar.path)) {
        throw new Error(
          `Precompressed sidecar "${sidecar.path}" collides with reserved release metadata file`,
        );
      }
    }
    generatedSidecars = generated.sidecars;
    if (deferGzipToPrecompress) {
      distInventory = distInventory.map((entry) => {
        const precomputedGzipBytes = generated.gzipByteLengths.get(entry.relativePath);
        if (precomputedGzipBytes !== undefined) {
          return { ...entry, gzipBytes: precomputedGzipBytes };
        }
        const rawBytes = distBufferMap.get(entry.relativePath);
        const gzLen = rawBytes !== undefined ? gzipSync(rawBytes, { level: 9 }).byteLength : 0;
        return { ...entry, gzipBytes: gzLen };
      });
    }
    precompressSummary = {
      enabled: true,
      sidecars: stripSidecarBuffers(generatedSidecars),
      totalGzipSidecarBytes: generated.totalGzipSidecarBytes,
      totalBrotliSidecarBytes: generated.totalBrotliSidecarBytes,
      skippedCount: generated.skippedCount,
      gzipReusedCount: generated.gzipReusedCount,
    };
  }

  const buildInfo = createBuildInfoDocument({
    projectRoot: resolvedRoot,
    identity,
    distInventory,
    ...(precompressSummary.sidecars.length > 0
      ? { precompressed: precompressSummary.sidecars }
      : {}),
  });

  const commitRange = readGitCommits(resolvedRoot, {
    ...(options.fromRef !== undefined ? { fromRef: options.fromRef } : {}),
    ...(options.toRef !== undefined ? { toRef: options.toRef } : {}),
    ...(options.maxCommits !== undefined ? { maxCommits: options.maxCommits } : {}),
    ...(options.includeMerges !== undefined ? { includeMerges: options.includeMerges } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
  });

  const releaseNotesMd = renderReleaseNotesMarkdown({
    identity,
    commitRange,
    artifactZipName: zipFileName,
    totalDistBytes: buildInfo.distTotalBytes,
    totalDistGzipBytes: buildInfo.distTotalGzipBytes,
    distManifestSha256: buildInfo.distManifestSha256,
  });
  const knownIssuesMd = resolveKnownIssuesContent(resolvedRoot, identity);
  const readmeTxt = renderPlayableReadme(identity, zipFileName);
  const buildInfoJson = `${JSON.stringify(buildInfo, null, 2)}\n`;

  // Clean stage dir and copy verified dist artifacts
  mkdirSync(resolvedReleaseDir, { recursive: true });
  rmSync(stageDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  mkdirSync(stageDir, { recursive: true });

  for (let i = 0; i < distInventory.length; i += 1) {
    const entry = distInventory[i]!;
    const dstPath = join(stageDir, entry.relativePath);
    mkdirSync(dirname(dstPath), { recursive: true });
    const cachedBuf = distBufferMap?.get(entry.relativePath);
    if (cachedBuf !== undefined) {
      writeFileSync(dstPath, cachedBuf);
    } else {
      copyFileSync(join(resolvedDistDir, entry.relativePath), dstPath);
    }
  }

  for (let i = 0; i < generatedSidecars.length; i += 1) {
    const sidecar = generatedSidecars[i]!;
    const sidecarDst = join(stageDir, sidecar.path);
    mkdirSync(dirname(sidecarDst), { recursive: true });
    writeFileSync(sidecarDst, sidecar.data);
  }

  writeFileSync(join(stageDir, BUILD_INFO_FILENAME), buildInfoJson, 'utf8');
  writeFileSync(join(stageDir, RELEASE_NOTES_FILENAME), releaseNotesMd, 'utf8');
  writeFileSync(join(stageDir, KNOWN_ISSUES_FILENAME), knownIssuesMd, 'utf8');
  writeFileSync(join(stageDir, PLAYABLE_README_FILENAME), readmeTxt, 'utf8');

  // Generate CHECKSUMS.sha256 over all package files (excluding CHECKSUMS.sha256 itself) without redundant gzip
  const checksumEntries: ChecksumEntry[] = [
    ...distInventory.map((entry) => ({
      relativePath: entry.relativePath,
      sha256: entry.sha256,
    })),
    ...generatedSidecars.map((sidecar) => ({
      relativePath: sidecar.path,
      sha256: sidecar.sha256,
    })),
    { relativePath: BUILD_INFO_FILENAME, sha256: sha256Hex(buildInfoJson) },
    { relativePath: RELEASE_NOTES_FILENAME, sha256: sha256Hex(releaseNotesMd) },
    { relativePath: KNOWN_ISSUES_FILENAME, sha256: sha256Hex(knownIssuesMd) },
    { relativePath: PLAYABLE_README_FILENAME, sha256: sha256Hex(readmeTxt) },
  ].sort((a, b) => compareCodePoint(a.relativePath, b.relativePath));
  const checksumsText = formatChecksumsFile(checksumEntries);
  writeFileSync(join(stageDir, CHECKSUMS_FILENAME), checksumsText, 'utf8');

  // Verify staged directory checksums immediately (single read pass, retaining buffers for ZIP)
  const {
    result: stageCheck,
    actualFiles: fullStageInventory,
    fileContents: stageFileContents,
  } = verifyDirectoryChecksumsWithInventory(
    stageDir,
    CHECKSUMS_FILENAME,
    { retainBuffers: true },
    resolvedRoot,
  );
  if (!stageCheck.ok || fullStageInventory === null || stageFileContents === undefined) {
    throw new Error(`Staged package checksum self-check failed: ${stageCheck.errors.join('; ')}`);
  }

  // Create deterministic ZIP with index.html at archive root (reusing already-verified buffers)
  const zipInputs = fullStageInventory.map((entry) => {
    const buf = stageFileContents.get(entry.relativePath);
    if (buf === undefined) {
      throw new Error(`Missing buffered content for staged file: ${entry.relativePath}`);
    }
    return { path: entry.relativePath, data: buf };
  });
  const zipBytesData = createDeterministicZip(zipInputs, {
    mtimeEpochSec: identity.buildEpochSec,
    ...(options.compressionLevel !== undefined
      ? { compressionLevel: options.compressionLevel }
      : {}),
  });

  writeFileSync(zipPath, zipBytesData);
  const zipSha256 = sha256Hex(zipBytesData);
  writeFileSync(zipSha256Path, `${zipSha256}  ${zipFileName}\n`, 'utf8');

  // Round-trip ZIP integrity self-check against staged directory
  const parsedZip = readZipEntries(readFileSync(zipPath));
  if (parsedZip.length !== fullStageInventory.length) {
    throw new Error(
      `ZIP round-trip entry count mismatch: expected ${fullStageInventory.length}, got ${parsedZip.length}`,
    );
  }
  for (let i = 0; i < fullStageInventory.length; i += 1) {
    const expected = fullStageInventory[i]!;
    const actual = parsedZip[i]!;
    if (actual.path !== expected.relativePath) {
      throw new Error(
        `ZIP round-trip path order mismatch at index ${i}: expected "${expected.relativePath}", got "${actual.path}"`,
      );
    }
    const actualHash = sha256Hex(actual.data);
    if (actualHash !== expected.sha256) {
      throw new Error(
        `ZIP round-trip SHA-256 mismatch on "${expected.relativePath}": expected ${expected.sha256}, got ${actualHash}`,
      );
    }
  }

  return {
    identity,
    buildInfo,
    commitRange,
    releaseDir: resolvedReleaseDir,
    stageDir,
    zipPath,
    zipFileName,
    zipSha256Path,
    zipBytes: zipBytesData.byteLength,
    zipSha256,
    packageFileCount: fullStageInventory.length,
    checksumEntries,
    precompressSummary,
  };
}
