import { Buffer as NodeBuffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { Agent as HttpAgent, request as httpRequest } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  assertSafeChangelogWritePath,
  classifyCommit,
  parseChangelogCliArgs,
  parseGitLogOutput,
  readGitCommits,
  renderChangelogMarkdown,
  renderReleaseNotesMarkdown,
  runChangelogCli,
  validateGitRef,
} from '../tools/release/changelog.ts';
import {
  discoverReleaseGateTestFiles,
  formatReleasePipelineReport,
  formatReleasePipelineUsage,
  parseReleaseCliArgs,
  runReleaseCli,
  runReleasePipeline,
} from '../tools/release/cli.ts';
import {
  assembleReleasePackage,
  BUILD_INFO_FILENAME,
  CHECKSUMS_FILENAME,
  formatChecksumsFile,
  KNOWN_ISSUES_FILENAME,
  parseChecksumsFile,
  PLAYABLE_README_FILENAME,
  RELEASE_NOTES_FILENAME,
  verifyDirectoryChecksums,
  verifyDirectoryChecksumsWithInventory,
} from '../tools/release/package.ts';
import {
  assertSafeBaseDir,
  hasWindowsReservedDeviceSegment,
  inspectPathColonAndReservedDevice,
  relativeForPathPlatform,
  resolveForPathPlatform,
  stripSharedBasePrefix,
  validateChromePath,
} from '../tools/release/path-safety.ts';
import { computeInventoryManifestSha256, resolveOutDirSafe } from '../tools/release/repro.ts';
import { resolveBuildIdentity } from '../tools/release/version.ts';
import {
  BOOT_SHELL_DISMISSED_SNIPPET,
  clientAcceptsGzip,
  createChromeStderrTracker,
  DEFAULT_VERIFY_MAX_MOBILE_WEBGL_PROGRAMS,
  evaluateVerifyWebglProgramBudget,
  findLatestReleaseZip,
  formatVerifyCliUsage,
  formatVerifyReport,
  isExpectedJsBundleUrl,
  isLeakedSameOriginSubpathRequest,
  normalizeVerifySubpath,
  parseDevToolsEndpoint,
  parseVerifyCliArgs,
  resolveChromeExecutable,
  resolveStaticRequestFile,
  resolveVerifyChecksumBaseDir,
  runVerifyCli,
  startStaticReleaseServer,
  statOptionalZipSidecar,
  verifyReleaseArtifact,
  WEBGL_TELEMETRY_PRELOAD_SCRIPT,
  type ReleaseVerificationReport,
} from '../tools/release/verify.ts';
import { WEBGL_TELEMETRY_PRELOAD_SCRIPT as BENCH_WEBGL_TELEMETRY_PRELOAD_SCRIPT } from '../tools/release/bench-load.ts';
import {
  crc32,
  createDeterministicZip,
  epochSecToDosDateTimeUtc,
  extractZipSafe,
  normalizeZipEntryPath,
  readZipEntries,
} from '../tools/release/zip.ts';
import { CONFIG_ROOT } from '../vite.config.ts';

const TEXT_ENCODER = new TextEncoder();

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

async function withTempDirAsync<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

function runGitIn(
  repoDir: string,
  args: readonly string[],
  extraEnv?: Readonly<Record<string, string>>,
): string {
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(cleanEnv)) {
    if (key.toUpperCase().startsWith('GIT_')) {
      delete cleanEnv[key];
    }
  }
  if (extraEnv !== undefined) {
    Object.assign(cleanEnv, extraEnv);
  }
  const res = spawnSync('git', ['-C', repoDir, ...args], {
    cwd: repoDir,
    env: cleanEnv,
    encoding: 'utf8',
    stdio: 'pipe',
    windowsHide: true,
    timeout: 10_000,
  });
  if (res.error !== undefined || res.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed in ${repoDir}: status=${String(res.status)} stderr=${String(res.stderr ?? '')}`,
    );
  }
  return typeof res.stdout === 'string' ? res.stdout.trim() : '';
}

function makeFakeDist(distDir: string, versionTag: string, shortSha: string, epochIso: string): void {
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'assets', 'index-abc123.js'), 'console.log("ashtide");\n', 'utf8');
  writeFileSync(
    join(distDir, 'index.html'),
    [
      '<!doctype html>',
      '<html><head>',
      `<meta name="ashtide-version" content="${versionTag}">`,
      `<meta name="ashtide-commit" content="${shortSha}">`,
      `<meta name="ashtide-build-epoch" content="${epochIso}">`,
      '<script type="module" src="./assets/index-abc123.js"></script>',
      '</head><body><div id="app"></div></body></html>',
    ].join('\n'),
    'utf8',
  );
}

describe('tools/release/zip.ts deterministic PKZIP writer & safe reader', () => {
  it('computes exact IEEE 802.3 CRC-32 and UTC MS-DOS date/time boundaries', () => {
    expect(crc32(new Uint8Array(0))).toBe(0x00000000);
    expect(crc32(TEXT_ENCODER.encode('123456789'))).toBe(0xcbf43926);

    // Pre-1980 clamps to 1980-01-01T00:00:00Z
    const minDos = epochSecToDosDateTimeUtc(0);
    expect(minDos.dosDate).toBe((0 << 9) | (1 << 5) | 1);
    expect(minDos.dosTime).toBe(0);

    // Exact UTC components: 2026-12-07T03:15:31Z -> seconds rounded down to 30 (15 * 2)
    const sampleEpoch = Math.floor(Date.UTC(2026, 11, 7, 3, 15, 31) / 1000);
    const sampleDos = epochSecToDosDateTimeUtc(sampleEpoch);
    expect(sampleDos.dosDate).toBe(((2026 - 1980) << 9) | (12 << 5) | 7);
    expect(sampleDos.dosTime).toBe((3 << 11) | (15 << 5) | 15);
  });

  it('produces 100% byte-identical ZIP archives independent of input order and round-trips STORE + DEFLATE entries', () => {
    const compressible = TEXT_ENCODER.encode('Ashtide deterministic release payload!\n'.repeat(120));
    const tiny = TEXT_ENCODER.encode('hi');
    const empty = new Uint8Array(0);
    const fixedEpoch = Math.floor(Date.UTC(2026, 11, 7, 12, 0, 0) / 1000);

    const zipA = createDeterministicZip(
      [
        { path: 'assets/app.js', data: compressible },
        { path: 'index.html', data: tiny },
        { path: 'empty.txt', data: empty },
      ],
      { mtimeEpochSec: fixedEpoch },
    );
    const zipB = createDeterministicZip(
      [
        { path: 'empty.txt', data: empty },
        { path: 'index.html', data: tiny },
        { path: 'assets/app.js', data: compressible },
      ],
      { mtimeEpochSec: fixedEpoch },
    );

    expect(zipA).toEqual(zipB);

    const entries = readZipEntries(zipA);
    expect(entries.map((e) => e.path)).toEqual(['assets/app.js', 'empty.txt', 'index.html']);
    expect(entries[0]?.compressionMethod).toBe(8); // DEFLATE
    expect(entries[0]?.compressedBytes).toBeLessThan(compressible.byteLength);
    expect(entries[0]?.data).toEqual(compressible);
    expect(entries[1]?.compressionMethod).toBe(0); // STORE for empty
    expect(entries[1]?.data).toEqual(empty);
    expect(entries[2]?.compressionMethod).toBe(0); // STORE when deflate is not smaller
    expect(entries[2]?.data).toEqual(tiny);
  });

  it('rejects unsafe paths, duplicates, corrupted CRC-32, Zip Slip, symlinks, and zip-bomb limits', () => {
    expect(() => normalizeZipEntryPath('')).toThrow();
    expect(() => normalizeZipEntryPath('/etc/passwd')).toThrow();
    expect(() => normalizeZipEntryPath('../evil.txt')).toThrow();
    expect(() => normalizeZipEntryPath('a/../b.txt')).toThrow();
    expect(() => normalizeZipEntryPath('a\\b.txt')).toThrow();
    expect(() => normalizeZipEntryPath('C:/evil.txt')).toThrow();
    expect(() => normalizeZipEntryPath('assets/CON.txt')).toThrow();
    expect(() => normalizeZipEntryPath('assets/CON .txt')).toThrow();
    expect(() => normalizeZipEntryPath('assets/index.html:$DATA')).toThrow();
    expect(() => normalizeZipEntryPath('assets/trailing ')).toThrow();
    expect(() => normalizeZipEntryPath('assets/trailing.')).toThrow();

    expect(() =>
      createDeterministicZip([
        { path: 'README.txt', data: TEXT_ENCODER.encode('a') },
        { path: 'readme.txt', data: TEXT_ENCODER.encode('b') },
      ]),
    ).toThrow(/Duplicate or case-colliding/);

    expect(() =>
      createDeterministicZip([
        { path: 'assets', data: TEXT_ENCODER.encode('file') },
        { path: 'assets/app.js', data: TEXT_ENCODER.encode('js') },
      ]),
    ).toThrow(/collides between file and directory/);

    // Corrupted payload triggers CRC-32 failure
    const validZip = createDeterministicZip(
      [{ path: 'hello.txt', data: TEXT_ENCODER.encode('hello world') }],
      { mtimeEpochSec: 1_700_000_000, compressionLevel: 0 },
    );
    const tamperedCrcZip = validZip.slice();
    // Payload starts at 30 + "hello.txt".length (9) = 39
    tamperedCrcZip[39] = (tamperedCrcZip[39]! ^ 0xff) & 0xff;
    expect(() => readZipEntries(tamperedCrcZip)).toThrow(/CRC-32 mismatch/);

    // Crafted Zip Slip entry ("../evil.t") rewritten in both LFH and CD must be rejected
    const zipSlipBytes = validZip.slice();
    const evilName = TEXT_ENCODER.encode('../evil.t'); // same length 9 as "hello.txt"
    zipSlipBytes.set(evilName, 30); // Local File Header filename
    const cdOffset = new DataView(zipSlipBytes.buffer).getUint32(zipSlipBytes.byteLength - 6, true);
    zipSlipBytes.set(evilName, cdOffset + 46); // Central Directory filename
    expect(() => readZipEntries(zipSlipBytes)).toThrow(/invalid or traversal segment/);

    // Crafted UNIX symlink entry (both Linux hostOs=3 and macOS hostOs=19) & Windows reparse point rejected
    const symlinkZip = validZip.slice();
    new DataView(symlinkZip.buffer).setUint32(cdOffset + 38, (0o120777 << 16) >>> 0, true);
    expect(() => readZipEntries(symlinkZip)).toThrow(/Forbidden symlink entry/);

    const macSymlinkZip = validZip.slice();
    const macView = new DataView(macSymlinkZip.buffer);
    macView.setUint16(cdOffset + 4, (19 << 8) | 20, true); // macOS Darwin hostOs=19
    macView.setUint32(cdOffset + 38, (0o120777 << 16) >>> 0, true);
    expect(() => readZipEntries(macSymlinkZip)).toThrow(/Forbidden symlink entry/);

    const winReparseZip = validZip.slice();
    const winView = new DataView(winReparseZip.buffer);
    winView.setUint16(cdOffset + 4, (10 << 8) | 20, true); // NTFS hostOs=10
    winView.setUint32(cdOffset + 38, 0x0400, true);
    expect(() => readZipEntries(winReparseZip)).toThrow(/Forbidden Windows reparse-point/);

    // Central Directory trailing-record smuggling (cdSize spans 2 records while totalEntries=1) rejected
    const twoEntryZip = createDeterministicZip(
      [
        { path: 'a.txt', data: TEXT_ENCODER.encode('a') },
        { path: 'b.txt', data: TEXT_ENCODER.encode('b') },
      ],
      { mtimeEpochSec: 1_700_000_000, compressionLevel: 0 },
    );
    const smuggledZip = twoEntryZip.slice();
    const smuggleView = new DataView(smuggledZip.buffer);
    const smuggleEocd = smuggledZip.byteLength - 22;
    smuggleView.setUint16(smuggleEocd + 8, 1, true);
    smuggleView.setUint16(smuggleEocd + 10, 1, true);
    expect(() => readZipEntries(smuggledZip)).toThrow(/Central Directory length mismatch/);

    // Zip bomb budget limit & forged small uncompressedSize header enforced during inflation
    const bigPayload = TEXT_ENCODER.encode('A'.repeat(20_000));
    const bombZip = createDeterministicZip([{ path: 'big.txt', data: bigPayload }]);
    expect(() => readZipEntries(bombZip, { maxTotalUncompressedBytes: 4096 })).toThrow(
      /extraction size limit exceeded/,
    );
    const forgedBombZip = bombZip.slice();
    const forgedView = new DataView(forgedBombZip.buffer);
    const forgedCd = forgedView.getUint32(forgedBombZip.byteLength - 6, true);
    forgedView.setUint32(22, 10, true); // LFH forged uncompressed size = 10
    forgedView.setUint32(forgedCd + 24, 10, true); // CD forged uncompressed size = 10
    expect(() => readZipEntries(forgedBombZip)).toThrow(/Failed to inflate ZIP entry/);

    // Safe extraction verifies files & refuses symlink destination or symlink ancestor inside destination
    withTempDir('ashtide-rel-zip-ext-', (dir) => {
      const targetDir = join(dir, 'out');
      const extracted = extractZipSafe(validZip, targetDir);
      expect(extracted).toHaveLength(1);
      expect(readFileSync(join(targetDir, 'hello.txt'), 'utf8')).toBe('hello world');

      const linkDest = join(dir, 'link-dest');
      symlinkSync(targetDir, linkDest, process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => extractZipSafe(validZip, linkDest)).toThrow(
        /Refusing to extract ZIP into non-directory or symlink/,
      );

      // Pre-existing junction inside destination matching nested ZIP entry directory is blocked before mkdir/write
      const nestedZip = createDeterministicZip([
        { path: 'sub/nested/pwn.txt', data: TEXT_ENCODER.encode('nope') },
      ]);
      const poisonDest = join(dir, 'poison');
      const outside = join(dir, 'outside');
      mkdirSync(poisonDest, { recursive: true });
      mkdirSync(outside, { recursive: true });
      symlinkSync(outside, join(poisonDest, 'sub'), process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => extractZipSafe(nestedZip, poisonDest)).toThrow(
        /collides with symlink or non-directory/,
      );
      expect(existsSync(join(outside, 'nested'))).toBe(false);
    });
  });

  it('[QA-1] extractZipSafe supports baseDir for POSIX colon/reserved tmpdir & rejects hazardous targets and invalid baseDir', () => {
    const invalidZip = new Uint8Array([1, 2, 3]);
    const validZip = createDeterministicZip([
      { path: 'hello.txt', data: TEXT_ENCODER.encode('qa1-base-dir-ok') },
    ]);

    // 1. Mocked POSIX platform with colon + Windows-reserved TMPDIR ancestors
    const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    try {
      const colonTmpDir = resolve('/tmp/job:123/aux');
      const directColonRoot = resolve('/builds/org:ashtide');

      // (a) Passing colonTmpDir as baseDir strips ambient POSIX colon/reserved ancestors cleanly
      // and proceeds past path-safety (failing on archive validation, NOT raw-colon/raw-reserved)
      let safeUnderColonErr: unknown = null;
      try {
        extractZipSafe(invalidZip, resolve(colonTmpDir, 'extract-dir'), {
          baseDir: colonTmpDir,
        });
      } catch (err) {
        safeUnderColonErr = err;
      }
      expect(safeUnderColonErr).toBeInstanceOf(Error);
      const safeUnderColonMsg = (safeUnderColonErr as Error).message;
      expect(safeUnderColonMsg).toMatch(/Invalid ZIP archive/i);
      expect(safeUnderColonMsg).not.toMatch(
        /Invalid ZIP extract destination|raw-colon|resolved-colon|raw-reserved|resolved-reserved/i,
      );

      // Relative destination under colonTmpDir and '.' under directly colon-named root also pass path-safety
      expect(() =>
        extractZipSafe(invalidZip, 'extract-dir', { baseDir: colonTmpDir }),
      ).toThrow(/Invalid ZIP archive/i);
      expect(() =>
        extractZipSafe(invalidZip, '.', { baseDir: directColonRoot }),
      ).toThrow(/Invalid ZIP archive/i);

      // Without baseDir, ambient colon ancestor is still caught (proving baseDir is active)
      expect(() => extractZipSafe(invalidZip, resolve(colonTmpDir, 'extract-dir'))).toThrow(
        /Invalid ZIP extract destination.*raw-colon/i,
      );

      // Hazardous leaf/relative segments MUST STILL be rejected even when baseDir matches colonTmpDir
      expect(() =>
        extractZipSafe(invalidZip, resolve(colonTmpDir, 'extract-dir:ads'), {
          baseDir: colonTmpDir,
        }),
      ).toThrow(/Invalid ZIP extract destination.*raw-colon/i);
      expect(() =>
        extractZipSafe(invalidZip, resolve(colonTmpDir, 'AUX'), {
          baseDir: colonTmpDir,
        }),
      ).toThrow(/Invalid ZIP extract destination.*raw-reserved/i);
      expect(() =>
        extractZipSafe(invalidZip, 'aux/../extract-dir', {
          baseDir: colonTmpDir,
        }),
      ).toThrow(/Invalid ZIP extract destination.*raw-reserved/i);

      // (b) Invalid baseDir values reject fail-closed with Invalid baseDir
      for (const badBaseDir of [
        '',
        '   ',
        '/tmp/\nevil',
        '/tmp/bad\x00',
        '/tmp/bad\x7f',
        '\\\\?\\C:\\tmp',
        'C:rel',
      ]) {
        expect(() =>
          extractZipSafe(invalidZip, 'extract-dir', { baseDir: badBaseDir }),
        ).toThrow(/Invalid baseDir/i);
      }
    } finally {
      if (origPlatformDesc !== undefined) {
        Object.defineProperty(process, 'platform', origPlatformDesc);
      }
    }

    // 2. Real filesystem extraction with baseDir (both absolute and relative destDir resolve under baseDir, never CWD)
    withTempDir('ashtide-qa1-ext-', (tempRoot) => {
      const absTarget = join(tempRoot, 'abs-extract');
      const absExtracted = extractZipSafe(validZip, absTarget, { baseDir: tempRoot });
      expect(absExtracted).toHaveLength(1);
      expect(readFileSync(join(absTarget, 'hello.txt'), 'utf8')).toBe('qa1-base-dir-ok');

      const relSubdir = 'ashtide-qa1-rel-extract';
      const accidentalCwdDir = resolve(process.cwd(), relSubdir);
      const existedInCwdBefore = existsSync(accidentalCwdDir);
      try {
        const relExtracted = extractZipSafe(validZip, relSubdir, { baseDir: tempRoot });
        expect(relExtracted).toHaveLength(1);
        expect(readFileSync(join(tempRoot, relSubdir, 'hello.txt'), 'utf8')).toBe('qa1-base-dir-ok');
        expect(existsSync(accidentalCwdDir)).toBe(existedInCwdBefore);
      } finally {
        if (!existedInCwdBefore && existsSync(accidentalCwdDir)) {
          rmSync(accidentalCwdDir, { recursive: true, force: true });
        }
      }

      // Invalid baseDir also throws on host platform before creating destDir
      const neverCreated = join(tempRoot, 'should-not-exist');
      for (const badBaseDir of ['', '   ', '/tmp/\nevil']) {
        expect(() =>
          extractZipSafe(validZip, neverCreated, { baseDir: badBaseDir }),
        ).toThrow(/Invalid baseDir/i);
      }
      expect(existsSync(neverCreated)).toBe(false);
    });
  });
});

describe('tools/release/changelog.ts deterministic git categorization & rendering', () => {
  it('validates git refs strictly and classifies commit subjects into release categories', () => {
    expect(validateGitRef('HEAD', 'to')).toBe('HEAD');
    expect(validateGitRef('v0.1.0', 'from')).toBe('v0.1.0');
    expect(() => validateGitRef('--exec=calc', 'from')).toThrow(/Invalid git from ref/);
    expect(() => validateGitRef('a..b', 'from')).toThrow(/Invalid git from ref/);
    expect(() => validateGitRef('HEAD@{0}', 'to')).toThrow(/Invalid git to ref/);

    expect(classifyCommit('feat(release): add deterministic zip packager')).toBe('release');
    expect(classifyCommit('feat(boss): add Tide 5 Ironspine lunge')).toBe('boss');
    expect(classifyCommit('feat(ashlings): add cinder brood behavior')).toBe('ashling');
    expect(classifyCommit('feat(cards): add Batch 3B synergy')).toBe('cards');
    expect(classifyCommit('feat(sim): add throttle cooling curve')).toBe('core');
    expect(classifyCommit('perf(render): eliminate WebGL strokePath')).toBe('visuals');
    expect(classifyCommit('chore(balance): tune Tide 6 economy')).toBe('balance');
    expect(classifyCommit('fix(touch,sim): release dropped pointerup')).toBe('fixes');
    expect(classifyCommit('misc cleanup')).toBe('other');

    const parsed = parseGitLogOutput(
      `${'a'.repeat(40)}\x1faaaaaaa\x1f1700000000\x1ffix(cards): preserve | pipes & "quotes"\x1e`,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.subject).toBe('fix(cards): preserve | pipes & "quotes"');
    expect(parsed[0]?.category).toBe('cards');
  });

  it('reads isolated git ranges and renders deterministic release notes & changelog markdown', () => {
    withTempDir('ashtide-rel-chg-', (repoDir) => {
      runGitIn(repoDir, ['init', '-b', 'main']);
      writeFileSync(join(repoDir, 'package.json'), JSON.stringify({ version: '0.1.0' }), 'utf8');
      writeFileSync(join(repoDir, 'a.txt'), '1\n', 'utf8');
      runGitIn(repoDir, ['add', '.']);
      const commit = (msg: string, epochSec: number): string => {
        runGitIn(
          repoDir,
          [
            '-c',
            'user.name=Test',
            '-c',
            'user.email=test@ashtide.local',
            '-c',
            'commit.gpgsign=false',
            'commit',
            '-m',
            msg,
          ],
          {
            GIT_AUTHOR_DATE: `${epochSec} +0000`,
            GIT_COMMITTER_DATE: `${epochSec} +0000`,
          },
        );
        return runGitIn(repoDir, ['rev-parse', 'HEAD']);
      };

      const c1 = commit('feat(sim): initial core engine', 1_730_000_000);
      // Configure core.abbrev=12 and forge a raw leading-dash tag ref to verify determinism & safety
      runGitIn(repoDir, ['config', 'core.abbrev', '12']);
      mkdirSync(join(repoDir, '.git', 'refs', 'tags'), { recursive: true });
      writeFileSync(join(repoDir, '.git', 'refs', 'tags', '-n0'), `${c1}\n`, 'utf8');
      writeFileSync(join(repoDir, 'a.txt'), '2\n', 'utf8');
      runGitIn(repoDir, ['add', '.']);
      commit('feat(release): add subpath base and build:verify', 1_730_003_600);
      writeFileSync(join(repoDir, 'a.txt'), '3\n', 'utf8');
      runGitIn(repoDir, ['add', '.']);
      commit('fix(boss): clamp entrance engage depth', 1_730_007_200);

      // Auto-discovered unsafe leading-dash tag "-n0" must be ignored safely
      const autoRange = readGitCommits(repoDir, { toRef: 'HEAD' });
      expect(autoRange.available).toBe(true);
      expect(autoRange.fromRef).toBeNull();
      expect(autoRange.commits).toHaveLength(3);
      // Even with core.abbrev=12, shortSha MUST remain deterministic 7 chars
      expect(autoRange.commits.every((c) => c.shortSha.length === 7)).toBe(true);

      const range = readGitCommits(repoDir, { fromRef: c1, toRef: 'HEAD' });
      expect(range.available).toBe(true);
      expect(range.commits).toHaveLength(2);
      expect(range.commits.map((c) => c.category)).toEqual(['boss', 'release']);
      expect(range.commits.every((c) => c.shortSha.length === 7)).toBe(true);

      const identity = resolveBuildIdentity(repoDir, { env: {} });
      const notes1 = renderReleaseNotesMarkdown({ identity, commitRange: range });
      const notes2 = renderReleaseNotesMarkdown({ identity, commitRange: range });
      expect(notes1).toBe(notes2);
      expect(notes1).toContain('### 执潮者与首领（1）');
      expect(notes1).toContain('### 构建、发布与交付（1）');

      const changelog = renderChangelogMarkdown({ identity, commitRange: range });
      expect(changelog).toContain(`## [${identity.versionTag}]`);
      expect(changelog).toContain('fix(boss): clamp entrance engage depth');
    });
  }, 30_000);

  it('[R175-5] validateGitRef rejects control characters before trimming, leading ^/~/slash/dash/dot/plus, and //', () => {
    // Valid refs still accepted (including regular space trimming & @ / ~ / ^ / + in valid positions)
    expect(validateGitRef('HEAD', 'to')).toBe('HEAD');
    expect(validateGitRef('  HEAD  ', 'to')).toBe('HEAD');
    expect(validateGitRef('HEAD~1', 'from')).toBe('HEAD~1');
    expect(validateGitRef('HEAD^2', 'from')).toBe('HEAD^2');
    expect(validateGitRef('@', 'to')).toBe('@');
    expect(validateGitRef('@~1', 'from')).toBe('@~1');
    expect(validateGitRef('refs/heads/main', 'to')).toBe('refs/heads/main');
    expect(validateGitRef('v0.1.0+rc1', 'from')).toBe('v0.1.0+rc1');
    expect(validateGitRef('_release/v1.0', 'from')).toBe('_release/v1.0');

    // Control characters MUST be rejected BEFORE .trim() strips leading/trailing \t, \n, \r, \v, \f
    for (const ctrlRef of [
      'HEAD\n',
      '\nHEAD',
      'HEAD\r',
      '\r\nHEAD',
      '\tHEAD',
      'HEAD\t',
      'HEAD\0',
      'v0.1.0\x1f',
      'v0.1.0\x7f',
    ]) {
      expect(() => validateGitRef(ctrlRef, 'from'), `expected control-char reject for ${JSON.stringify(ctrlRef)}`).toThrow(
        /Invalid git from ref/,
      );
      expect(() => validateGitRef(ctrlRef, 'from'), `expected control-char reason for ${JSON.stringify(ctrlRef)}`).toThrow(
        /control characters/i,
      );
    }

    // Disallowed leading characters (^, ~, /, -, ., +), trailing dot/slash (preventing git `...` smuggling), and consecutive slashes (//) MUST be rejected
    for (const badRef of [
      '^HEAD',
      '^v0.1.0',
      '~1',
      '/refs/heads/main',
      '/HEAD',
      '-n0',
      '.hidden',
      '+v1',
      'refs//heads/main',
      'a//b',
      'v0.1.0.',
      'HEAD.',
      'refs/heads/',
    ]) {
      expect(() => validateGitRef(badRef, 'to'), `expected reject for ${JSON.stringify(badRef)}`).toThrow(
        /Invalid git to ref/,
      );
    }
  });

  it('[R175-3] assertSafeChangelogWritePath validates ambientBaseDir and refuses poisoned TMPDIR/TEMP/TMP symlink bypasses', () => {
    // ambientBaseDir validation when explicitly provided
    for (const [badBase, reasonPattern] of [
      ['', /non-empty/i],
      ['   ', /non-empty/i],
      ['/tmp/bad\0dir', /control characters/i],
      ['/tmp/bad\ndir', /control characters/i],
      ['/tmp/bad\rdir', /control characters/i],
      ['/tmp/bad\tdir', /control characters/i],
      ['/tmp/bad\x7fdir', /control characters/i],
      ['\\\\?\\C:\\tmp', /device or verbatim/i],
      ['\\\\.\\pipe\\base', /device or verbatim/i],
      ['//?/D:/tmp', /device or verbatim/i],
      ['C:rel\\base', /drive-relative/i],
      ['D:sub', /drive-relative/i],
    ] as const) {
      expect(
        () => assertSafeChangelogWritePath('NOTES.md', badBase),
        `expected reject for ambientBaseDir=${JSON.stringify(badBase)}`,
      ).toThrow(reasonPattern);
    }

    withTempDir('ashtide-rel-r175-3-chg-', (sandbox) => {
      const repoDir = join(sandbox, 'repo');
      const outsideDir = join(sandbox, 'outside');
      mkdirSync(repoDir, { recursive: true });
      mkdirSync(outsideDir, { recursive: true });
      const linkPath = join(repoDir, 'link-out');
      symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

      // Workspace-local absolute TMPDIR/TEMP/TMP pointing at (or inside) a repo symlink MUST NOT whitelist it
      const prevTemp = process.env.TEMP;
      const prevTmp = process.env.TMP;
      const prevTmpdir = process.env.TMPDIR;
      try {
        for (const poisonedTmp of [linkPath, join(linkPath, 'nested')]) {
          process.env.TEMP = poisonedTmp;
          process.env.TMP = poisonedTmp;
          process.env.TMPDIR = poisonedTmp;
          expect(
            () => assertSafeChangelogWritePath('link-out/NOTES.md', repoDir),
            `expected symlink rejection with TEMP=${poisonedTmp}`,
          ).toThrow(/Invalid --write path.*symbolic link/i);
        }
      } finally {
        if (prevTemp === undefined) delete process.env.TEMP;
        else process.env.TEMP = prevTemp;
        if (prevTmp === undefined) delete process.env.TMP;
        else process.env.TMP = prevTmp;
        if (prevTmpdir === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = prevTmpdir;
      }

      // Relative TMPDIR/TEMP/TMP = 'link-out' in a child process with cwd=repoDir MUST NOT whitelist symlink
      const childEnv: NodeJS.ProcessEnv = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (v === undefined) continue;
        const upper = k.toUpperCase();
        if (upper === 'TEMP' || upper === 'TMP' || upper === 'TMPDIR') continue;
        childEnv[k] = v;
      }
      childEnv.TEMP = 'link-out';
      childEnv.TMP = 'link-out';
      childEnv.TMPDIR = 'link-out';
      const changelogModPath = resolve(CONFIG_ROOT, 'tools', 'release', 'changelog.ts');
      const relTmpChild = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import { pathToFileURL } from 'node:url';
           const mod = await import(pathToFileURL(process.argv[1]).href);
           mod.assertSafeChangelogWritePath(process.argv[2]);`,
          changelogModPath,
          'link-out/NOTES.md',
        ],
        {
          cwd: repoDir,
          env: childEnv,
          encoding: 'utf8',
          stdio: 'pipe',
          windowsHide: true,
          timeout: 15_000,
        },
      );
      expect(relTmpChild.status).not.toBe(0);
      expect(relTmpChild.stderr).toMatch(/Invalid --write path.*symbolic link/i);
      expect(existsSync(join(outsideDir, 'NOTES.md'))).toBe(false);

      // Positive regression guard: normal write path inside repoDir under system tmpdir() succeeds
      expect(assertSafeChangelogWritePath('out/NOTES.md', repoDir)).toBe(
        resolve(repoDir, 'out', 'NOTES.md'),
      );
    });
  });
});

describe('tools/release/package.ts & verify.ts deterministic packaging, checksums & HTTP verification', () => {
  it('formatChecksumsFile / parseChecksumsFile / verifyDirectoryChecksums detects tampering, missing, and extra files', () => {
    withTempDir('ashtide-rel-chk-', (dir) => {
      mkdirSync(join(dir, 'assets'), { recursive: true });
      const html = '<html>ok</html>';
      const js = 'console.log(1);';
      writeFileSync(join(dir, 'index.html'), html, 'utf8');
      writeFileSync(join(dir, 'assets', 'app.js'), js, 'utf8');

      const manifest = formatChecksumsFile([
        { relativePath: 'index.html', sha256: createHash('sha256').update(html).digest('hex') },
        { relativePath: 'assets/app.js', sha256: createHash('sha256').update(js).digest('hex') },
      ]);
      expect(parseChecksumsFile(manifest).map((e) => e.relativePath)).toEqual([
        'assets/app.js',
        'index.html',
      ]);
      writeFileSync(join(dir, CHECKSUMS_FILENAME), manifest, 'utf8');

      // 1. Clean directory passes
      const passRes = verifyDirectoryChecksums(dir);
      expect(passRes.ok).toBe(true);
      expect(passRes.verifiedCount).toBe(2);

      // 2. Extra unlisted file fails
      writeFileSync(join(dir, 'sneaky.txt'), 'unlisted', 'utf8');
      const extraRes = verifyDirectoryChecksums(dir);
      expect(extraRes.ok).toBe(false);
      expect(extraRes.extra).toEqual(['sneaky.txt']);
      rmSync(join(dir, 'sneaky.txt'));

      // 3. Modified byte fails
      writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(2);', 'utf8');
      const tamperRes = verifyDirectoryChecksums(dir);
      expect(tamperRes.ok).toBe(false);
      expect(tamperRes.mismatches.map((m) => m.relativePath)).toEqual(['assets/app.js']);

      // 4. Missing file fails
      rmSync(join(dir, 'index.html'));
      const missingRes = verifyDirectoryChecksums(dir);
      expect(missingRes.ok).toBe(false);
      expect(missingRes.missing).toEqual(['index.html']);

      // 5. Malformed & unsafe lines rejected
      expect(() => parseChecksumsFile('not-a-hash  index.html\n')).toThrow(/Invalid CHECKSUMS/);
      expect(() => parseChecksumsFile(`${'a'.repeat(64)}  ../evil.js\n`)).toThrow(/Unsafe path/);
    });
  });

  it('assembleReleasePackage produces 100% SHA-256 byte-identical unpacked dirs and .zip across independent runs and verifies cleanly', async () => {
    await withTempDirAsync('ashtide-rel-pkg-e2e-', async (repoDir) => {
      runGitIn(repoDir, ['init', '-b', 'main']);
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );
      mkdirSync(join(repoDir, 'docs'), { recursive: true });
      writeFileSync(
        join(repoDir, 'docs', KNOWN_ISSUES_FILENAME),
        '# Known Issues\n\n- Documented test issue.\n',
        'utf8',
      );
      runGitIn(repoDir, ['add', '.']);
      runGitIn(
        repoDir,
        [
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@ashtide.local',
          '-c',
          'commit.gpgsign=false',
          'commit',
          '-m',
          'feat(release): seed fixture repo',
        ],
        {
          GIT_AUTHOR_DATE: '1740000000 +0000',
          GIT_COMMITTER_DATE: '1740000000 +0000',
        },
      );

      const identity = resolveBuildIdentity(repoDir, { env: {} });
      const distDir = join(repoDir, 'dist');
      makeFakeDist(distDir, identity.versionTag, identity.git.shortSha, identity.buildDateIso);

      const relOut1 = join(repoDir, 'release-a');
      const relOut2 = join(repoDir, 'release-b');

      const pkg1 = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: relOut1,
        identity,
      });
      const pkg2 = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: relOut2,
        identity,
      });

      // Determinism: ZIP archive bytes & SHA-256 must be 100% identical
      expect(pkg1.zipSha256).toBe(pkg2.zipSha256);
      expect(pkg1.zipBytes).toBe(pkg2.zipBytes);
      expect(readFileSync(pkg1.zipPath)).toEqual(readFileSync(pkg2.zipPath));

      // Required deliverable files present at stage root & ZIP root
      for (const reqFile of [
        'index.html',
        'assets/index-abc123.js',
        BUILD_INFO_FILENAME,
        CHECKSUMS_FILENAME,
        RELEASE_NOTES_FILENAME,
        KNOWN_ISSUES_FILENAME,
        PLAYABLE_README_FILENAME,
      ]) {
        expect(existsSync(join(pkg1.stageDir, reqFile)), `Missing ${reqFile}`).toBe(true);
      }
      expect(readFileSync(join(pkg1.stageDir, KNOWN_ISSUES_FILENAME), 'utf8')).toContain(
        'Documented test issue.',
      );

      // ZIP entries put index.html at archive root (itch.io compatible)
      const zipEntries = readZipEntries(readFileSync(pkg1.zipPath));
      expect(zipEntries.some((e) => e.path === 'index.html')).toBe(true);
      expect(zipEntries.some((e) => e.path === 'assets/index-abc123.js')).toBe(true);
      expect(zipEntries.some((e) => e.path === CHECKSUMS_FILENAME)).toBe(true);

      // Overlapping stageDir & distDir rejected
      const overlapReleaseDir = join(repoDir, 'release-overlap');
      const overlapDistDir = join(overlapReleaseDir, identity.artifactSlug);
      makeFakeDist(overlapDistDir, identity.versionTag, identity.git.shortSha, identity.buildDateIso);
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir: overlapDistDir,
          releaseDir: overlapReleaseDir,
          identity,
        }),
      ).toThrow(/must not overlap/);

      // Malicious caller-supplied artifactSlug traversal or reserved name rejected before any rmSync/write
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: relOut1,
          identity: { ...identity, artifactSlug: '../escape' },
        }),
      ).toThrow(/Unsafe artifactSlug/);
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: relOut1,
          identity: { ...identity, artifactSlug: 'CON' },
        }),
      ).toThrow(/Unsafe artifactSlug/);

      // Collision between dist artifact and reserved release metadata file rejected
      const collidingDist = join(repoDir, 'dist-collide');
      makeFakeDist(collidingDist, identity.versionTag, identity.git.shortSha, identity.buildDateIso);
      writeFileSync(join(collidingDist, 'readme.txt'), 'conflict', 'utf8');
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir: collidingDist,
          releaseDir: relOut1,
          identity,
        }),
      ).toThrow(/collides with reserved release metadata file/);

      // verifyReleaseArtifact (archive mode, skipBrowser) passes on clean zip
      const verifyOk = await verifyReleaseArtifact({
        zipPath: pkg1.zipPath,
        skipBrowser: true,
      });
      expect(verifyOk.ok).toBe(true);
      expect(verifyOk.zipSha256Verified).toBe(true);
      expect(verifyOk.checksumsOk).toBe(true);
      expect(verifyOk.htmlAuditErrors).toEqual([]);
      expect(verifyOk.buildInfo?.versionTag).toBe(identity.versionTag);

      // Sidecar .sha256 filename mismatch fails even when hash matches
      writeFileSync(pkg1.zipSha256Path, `${pkg1.zipSha256}  different-archive.zip\n`, 'utf8');
      const verifyWrongSidecarName = await verifyReleaseArtifact({
        zipPath: pkg1.zipPath,
        skipBrowser: true,
      });
      expect(verifyWrongSidecarName.ok).toBe(false);
      expect(verifyWrongSidecarName.zipSha256Verified).toBe(false);

      // Tampering ZIP sidecar .sha256 hash fails verification
      writeFileSync(pkg1.zipSha256Path, `${'0'.repeat(64)}  ${pkg1.zipFileName}\n`, 'utf8');
      const verifyBadSidecar = await verifyReleaseArtifact({
        zipPath: pkg1.zipPath,
        skipBrowser: true,
      });
      expect(verifyBadSidecar.ok).toBe(false);
      expect(verifyBadSidecar.zipSha256Verified).toBe(false);

      // Malformed build-info.json (files: [null] and missing git) fails cleanly without TypeError
      const malformedDir = join(repoDir, 'malformed-pkg');
      mkdirSync(join(malformedDir, 'assets'), { recursive: true });
      writeFileSync(join(malformedDir, 'index.html'), readFileSync(join(distDir, 'index.html')));
      writeFileSync(
        join(malformedDir, 'assets', 'index-abc123.js'),
        readFileSync(join(distDir, 'assets', 'index-abc123.js')),
      );
      writeFileSync(
        join(malformedDir, BUILD_INFO_FILENAME),
        JSON.stringify({ schemaVersion: 1, versionTag: 'v0.1.0', files: [null] }),
        'utf8',
      );
      const verifyMalformed = await verifyReleaseArtifact({
        dirPath: malformedDir,
        skipBrowser: true,
      });
      expect(verifyMalformed.ok).toBe(false);
      expect(verifyMalformed.buildInfo).toBeNull();
      expect(verifyMalformed.errors.some((e) => e.includes('files[0] must be an object'))).toBe(
        true,
      );

      // Tampering a file inside unpacked directory fails directory verification
      writeFileSync(join(pkg2.stageDir, 'README.txt'), 'tampered\n', 'utf8');
      const verifyTamperedDir = await verifyReleaseArtifact({
        dirPath: pkg2.stageDir,
        skipBrowser: true,
      });
      expect(verifyTamperedDir.ok).toBe(false);
      expect(verifyTamperedDir.checksumsOk).toBe(false);
    });
  }, 30_000);

  it('static release server serves root and subpath cleanly, redirects missing trailing slash, and blocks traversal', async () => {
    await withTempDirAsync('ashtide-rel-http-', async (rootDir) => {
      const pkgDir = join(rootDir, 'pkg');
      mkdirSync(join(pkgDir, 'assets'), { recursive: true });
      writeFileSync(join(pkgDir, 'index.html'), '<h1>Ashtide</h1>', 'utf8');
      writeFileSync(join(pkgDir, 'assets', 'app.js'), 'export const x = 1;', 'utf8');
      writeFileSync(join(rootDir, 'secret.txt'), 'top-secret', 'utf8');

      expect(normalizeVerifySubpath('ashtide-playtest')).toBe('/ashtide-playtest/');
      expect(() => normalizeVerifySubpath('.')).toThrow(/Invalid verify subpath/);
      expect(() => normalizeVerifySubpath('/./')).toThrow(/Invalid verify subpath/);
      expect(() => normalizeVerifySubpath('/../escape/')).toThrow(/Invalid verify subpath/);

      expect(resolveStaticRequestFile(pkgDir, '/ashtide-playtest?seed=1', '/ashtide-playtest/')).toEqual({
        status: 301,
        location: '/ashtide-playtest/?seed=1',
      });
      expect(resolveStaticRequestFile(pkgDir, '/%2e%2e/secret.txt', '/ashtide-playtest/')).toEqual({
        status: 403,
      });
      expect(resolveStaticRequestFile(pkgDir, '/assets\\app.js', '/ashtide-playtest/')).toEqual({
        status: 403,
      });

      const server = await startStaticReleaseServer(pkgDir, 0, '/ashtide-playtest/');
      try {
        const base = `http://127.0.0.1:${server.port}`;

        const rootRes = await fetch(`${base}/`);
        expect(rootRes.status).toBe(200);
        expect(await rootRes.text()).toBe('<h1>Ashtide</h1>');

        const subAssetRes = await fetch(`${base}/ashtide-playtest/assets/app.js`);
        expect(subAssetRes.status).toBe(200);
        expect(subAssetRes.headers.get('content-type')).toContain('text/javascript');
        expect(await subAssetRes.text()).toBe('export const x = 1;');

        const redirectRes = await fetch(`${base}/ashtide-playtest?seed=7`, { redirect: 'manual' });
        expect(redirectRes.status).toBe(301);
        expect(redirectRes.headers.get('location')).toBe('/ashtide-playtest/?seed=7');

        // Encoded backslash traversal is sent verbatim by fetch and rejected with 403
        const backslashRes = await fetch(`${base}/assets/%5capp.js`);
        expect(backslashRes.status).toBe(403);

        // Even if fetch normalizes %2e%2e before dispatch, outside secret.txt is never leaked
        const travRes = await fetch(`${base}/%2e%2e/secret.txt`);
        expect(travRes.status).toBeGreaterThanOrEqual(400);
        expect(await travRes.text()).not.toContain('top-secret');

        const missingRes = await fetch(`${base}/does-not-exist.js`);
        expect(missingRes.status).toBe(404);

        const postRes = await fetch(`${base}/`, { method: 'POST' });
        expect(postRes.status).toBe(405);
      } finally {
        await server.close();
      }
    });
  });

  it('parses CLI flags accurately for release, verify, and changelog commands and discovers gate test files', () => {
    expect(parseReleaseCliArgs([])).toMatchObject({
      help: false,
      json: false,
      skipChecks: false,
      noRepro: false,
      noBudget: false,
      precompress: false,
      smoke: false,
      port: 16819,
      subpath: '/ashtide-playtest/',
    });
    expect(
      parseReleaseCliArgs([
        '--tag=v0.2.0',
        '--smoke',
        '--no-budget',
        '--port=16819',
        '--out-dir=release-tmp',
      ]),
    ).toMatchObject({
      tag: 'v0.2.0',
      smoke: true,
      noBudget: true,
      port: 16819,
      releaseDir: 'release-tmp',
    });
    expect(
      parseReleaseCliArgs(['--baseline=prev/build-info.json', '--precompress', '--out-dir=release-tmp']),
    ).toMatchObject({
      noBudget: false,
      precompress: true,
      baselinePath: 'prev/build-info.json',
      releaseDir: 'release-tmp',
    });
    expect(
      parseReleaseCliArgs(['--baseline', 'prev/build-info.json']),
    ).toMatchObject({
      noBudget: false,
      baselinePath: 'prev/build-info.json',
    });
    expect(() => parseReleaseCliArgs(['--no-budget', '--baseline=prev/build-info.json'])).toThrow(
      /Cannot combine --no-budget with --baseline/,
    );
    expect(() => parseReleaseCliArgs(['--baseline'])).toThrow(/Missing value for flag --baseline/);
    expect(() => parseReleaseCliArgs(['--baseline', '--smoke'])).toThrow(
      /Missing value for flag --baseline/,
    );
    expect(() => parseReleaseCliArgs(['--baseline='])).toThrow(
      /Missing value for flag --baseline/,
    );
    expect(() => parseReleaseCliArgs(['--port=0'])).toThrow(/Invalid --port/);
    expect(() => parseReleaseCliArgs(['--tag=../evil'])).toThrow(/Invalid release tag/);
    expect(() => parseReleaseCliArgs(['--from=--exec=bad'])).toThrow(/Invalid git from ref/);
    expect(() => parseReleaseCliArgs(['--unknown'])).toThrow(/Unknown CLI argument/);

    expect(parseVerifyCliArgs(['--zip=release/a.zip', '--skip-browser', '--json'])).toMatchObject({
      zipPath: 'release/a.zip',
      skipBrowser: true,
      json: true,
    });
    expect(() => parseVerifyCliArgs(['--zip=a.zip', '--dir=a'])).toThrow(/Cannot combine/);

    expect(parseChangelogCliArgs(['--mode=changelog', '--max-commits=25'])).toMatchObject({
      mode: 'changelog',
      maxCommits: 25,
    });
    expect(() => parseChangelogCliArgs(['--mode=bad'])).toThrow(/Invalid --mode/);
    expect(() => parseChangelogCliArgs(['--from=--exec=bad'])).toThrow(/Invalid git from ref/);
    expect(() => parseChangelogCliArgs(['--to=--upload-pack=bad'])).toThrow(/Invalid git to ref/);
    // [Audit R148 #4] parseChangelogCliArgs rejects ASCII control chars BEFORE .trim()
    expect(() => parseChangelogCliArgs(['--write=\nnotes.md'])).toThrow(/control characters/i);
    expect(() => parseChangelogCliArgs(['--write', 'notes.md\r\n'])).toThrow(/control characters/i);

    const gateTests = discoverReleaseGateTestFiles(CONFIG_ROOT);
    expect(gateTests).toContain('tests/determinism.test.ts');
    expect(gateTests).toContain('tests/architecture.test.ts');
    expect(gateTests).toContain('tests/release-bench.test.ts');
    expect(gateTests).toContain('tests/release-budget.test.ts');
    expect(gateTests).toContain('tests/release-build.test.ts');
    expect(gateTests).toContain('tests/release-package.test.ts');
    expect(gateTests).toContain('tests/release-precompress.test.ts');
  });

  it('[DEF-12] zip.ts rejects unpaired UTF-16 surrogates, accepts DEFLATE empty dirs, and avoids creating destDir on bad archive', () => {
    // [DEF-12a] Unpaired UTF-16 surrogates must be rejected in ZIP paths while valid emoji pairs succeed
    expect(normalizeZipEntryPath('assets/🚀-ok.txt')).toBe('assets/🚀-ok.txt');
    expect(() => normalizeZipEntryPath('a\uD800.txt')).toThrow(/surrogate/i);
    expect(() => normalizeZipEntryPath('a\uDC00.txt')).toThrow(/surrogate/i);
    expect(() =>
      createDeterministicZip([
        { path: 'a\uD800.txt', data: new Uint8Array(0) },
        { path: 'a\uD801.txt', data: new Uint8Array(0) },
      ]),
    ).toThrow(/surrogate/i);

    // [DEF-12b] Valid external ZIP with DEFLATE-compressed empty directory entry (method=8, comp=2: 0x03 0x00)
    {
      const dirName = TEXT_ENCODER.encode('assets/');
      const dirPayload = new Uint8Array([0x03, 0x00]); // valid empty raw DEFLATE stream
      const fileName = TEXT_ENCODER.encode('assets/app.js');
      const fileData = TEXT_ENCODER.encode('export const ok = 1;');
      const fileCrc = crc32(fileData);

      const lfh1Len = 30 + dirName.byteLength + dirPayload.byteLength;
      const lfh2Len = 30 + fileName.byteLength + fileData.byteLength;
      const cd1Len = 46 + dirName.byteLength;
      const cd2Len = 46 + fileName.byteLength;
      const cdOffset = lfh1Len + lfh2Len;
      const cdSize = cd1Len + cd2Len;
      const buf = new Uint8Array(cdOffset + cdSize + 22);
      const dv = new DataView(buf.buffer);

      // LFH 1: assets/ (DEFLATE, comp=2, uncomp=0)
      let p = 0;
      dv.setUint32(p, 0x04034b50, true);
      dv.setUint16(p + 4, 20, true);
      dv.setUint16(p + 6, 0x0800, true);
      dv.setUint16(p + 8, 8, true); // DEFLATE
      dv.setUint32(p + 14, 0, true);
      dv.setUint32(p + 18, dirPayload.byteLength, true);
      dv.setUint32(p + 22, 0, true);
      dv.setUint16(p + 26, dirName.byteLength, true);
      buf.set(dirName, p + 30);
      buf.set(dirPayload, p + 30 + dirName.byteLength);
      p += lfh1Len;

      // LFH 2: assets/app.js (STORE)
      const lfh2Offset = p;
      dv.setUint32(p, 0x04034b50, true);
      dv.setUint16(p + 4, 20, true);
      dv.setUint16(p + 6, 0x0800, true);
      dv.setUint16(p + 8, 0, true);
      dv.setUint32(p + 14, fileCrc, true);
      dv.setUint32(p + 18, fileData.byteLength, true);
      dv.setUint32(p + 22, fileData.byteLength, true);
      dv.setUint16(p + 26, fileName.byteLength, true);
      buf.set(fileName, p + 30);
      buf.set(fileData, p + 30 + fileName.byteLength);
      p += lfh2Len;

      // CD 1: assets/
      dv.setUint32(p, 0x02014b50, true);
      dv.setUint16(p + 4, (3 << 8) | 20, true);
      dv.setUint16(p + 6, 20, true);
      dv.setUint16(p + 8, 0x0800, true);
      dv.setUint16(p + 10, 8, true);
      dv.setUint32(p + 16, 0, true);
      dv.setUint32(p + 20, dirPayload.byteLength, true);
      dv.setUint32(p + 24, 0, true);
      dv.setUint16(p + 28, dirName.byteLength, true);
      dv.setUint32(p + 38, (0o040755 << 16) >>> 0, true);
      dv.setUint32(p + 42, 0, true);
      buf.set(dirName, p + 46);
      p += cd1Len;

      // CD 2: assets/app.js
      dv.setUint32(p, 0x02014b50, true);
      dv.setUint16(p + 4, (3 << 8) | 20, true);
      dv.setUint16(p + 6, 20, true);
      dv.setUint16(p + 8, 0x0800, true);
      dv.setUint16(p + 10, 0, true);
      dv.setUint32(p + 16, fileCrc, true);
      dv.setUint32(p + 20, fileData.byteLength, true);
      dv.setUint32(p + 24, fileData.byteLength, true);
      dv.setUint16(p + 28, fileName.byteLength, true);
      dv.setUint32(p + 38, (0o100644 << 16) >>> 0, true);
      dv.setUint32(p + 42, lfh2Offset, true);
      buf.set(fileName, p + 46);
      p += cd2Len;

      // EOCD
      dv.setUint32(p, 0x06054b50, true);
      dv.setUint16(p + 8, 2, true);
      dv.setUint16(p + 10, 2, true);
      dv.setUint32(p + 12, cdSize, true);
      dv.setUint32(p + 16, cdOffset, true);

      const entries = readZipEntries(buf);
      expect(entries.map((e) => e.path)).toEqual(['assets/app.js']);
      expect(entries[0]?.data).toEqual(fileData);

      // STORE directory with non-zero CRC or LFH/CD mismatch must be rejected
      const badStoreDir = new Uint8Array(buf);
      const badStoreDv = new DataView(badStoreDir.buffer);
      // Convert dir entry to STORE (method=0, compSize=0) with bogus non-zero CRC=1
      badStoreDv.setUint16(8, 0, true);
      badStoreDv.setUint32(14, 1, true);
      badStoreDv.setUint32(18, 0, true);
      badStoreDv.setUint16(cdOffset + 10, 0, true);
      badStoreDv.setUint32(cdOffset + 16, 1, true);
      badStoreDv.setUint32(cdOffset + 20, 0, true);
      expect(() => readZipEntries(badStoreDir)).toThrow(/Invalid CRC-32 on directory entry/);

      const desyncStoreDir = new Uint8Array(buf);
      const desyncStoreDv = new DataView(desyncStoreDir.buffer);
      // STORE dir with CRC=0 and comp=0, but LFH name mutated to "x/xxxx/" != CD "assets/"
      desyncStoreDv.setUint16(8, 0, true);
      desyncStoreDv.setUint32(18, 0, true);
      desyncStoreDir.set(TEXT_ENCODER.encode('x/xxxx/'), 30);
      desyncStoreDv.setUint16(cdOffset + 10, 0, true);
      desyncStoreDv.setUint32(cdOffset + 20, 0, true);
      expect(() => readZipEntries(desyncStoreDir)).toThrow(/Local\/Central header mismatch for directory/);

      // DEFLATE directory inflating to non-empty bytes (even with uncomp=0) must be rejected
      const sneakyPayload = deflateRawSync(TEXT_ENCODER.encode('xy'));
      const sLfh1Len = 30 + dirName.byteLength + sneakyPayload.byteLength;
      const sCdOffset = sLfh1Len;
      const sCdLen = 46 + dirName.byteLength;
      const sneakyBuf = new Uint8Array(sCdOffset + sCdLen + 22);
      const sDv = new DataView(sneakyBuf.buffer);
      sDv.setUint32(0, 0x04034b50, true);
      sDv.setUint16(4, 20, true);
      sDv.setUint16(6, 0x0800, true);
      sDv.setUint16(8, 8, true);
      sDv.setUint32(14, 0, true);
      sDv.setUint32(18, sneakyPayload.byteLength, true);
      sDv.setUint32(22, 0, true);
      sDv.setUint16(26, dirName.byteLength, true);
      sneakyBuf.set(dirName, 30);
      sneakyBuf.set(sneakyPayload, 30 + dirName.byteLength);
      sDv.setUint32(sCdOffset, 0x02014b50, true);
      sDv.setUint16(sCdOffset + 4, (3 << 8) | 20, true);
      sDv.setUint16(sCdOffset + 6, 20, true);
      sDv.setUint16(sCdOffset + 8, 0x0800, true);
      sDv.setUint16(sCdOffset + 10, 8, true);
      sDv.setUint32(sCdOffset + 16, 0, true);
      sDv.setUint32(sCdOffset + 20, sneakyPayload.byteLength, true);
      sDv.setUint32(sCdOffset + 24, 0, true);
      sDv.setUint16(sCdOffset + 28, dirName.byteLength, true);
      sDv.setUint32(sCdOffset + 38, (0o040755 << 16) >>> 0, true);
      sDv.setUint32(sCdOffset + 42, 0, true);
      sneakyBuf.set(dirName, sCdOffset + 46);
      const sEocd = sCdOffset + sCdLen;
      sDv.setUint32(sEocd, 0x06054b50, true);
      sDv.setUint16(sEocd + 8, 1, true);
      sDv.setUint16(sEocd + 10, 1, true);
      sDv.setUint32(sEocd + 12, sCdLen, true);
      sDv.setUint32(sEocd + 16, sCdOffset, true);
      expect(() => readZipEntries(sneakyBuf)).toThrow(
        /Failed to inflate ZIP directory entry|Invalid non-empty directory entry/,
      );

      // Directory-mode entry missing trailing "/" and trailing "/" carrying regular-file UNIX mode must be rejected
      const dirModeNoSlash = new Uint8Array(buf);
      const dirNoSlashDv = new DataView(dirModeNoSlash.buffer);
      // Entry 2 ("assets/app.js") given UNIX directory mode 0o040755 without trailing "/"
      dirNoSlashDv.setUint32(cdOffset + cd1Len + 38, (0o040755 << 16) >>> 0, true);
      expect(() => readZipEntries(dirModeNoSlash)).toThrow(/directory-mode entry.*missing trailing/);

      const dirPathRegMode = new Uint8Array(buf);
      const dirRegDv = new DataView(dirPathRegMode.buffer);
      // Entry 1 ("assets/") given UNIX regular-file mode 0o100644
      dirRegDv.setUint32(cdOffset + 38, (0o100644 << 16) >>> 0, true);
      expect(() => readZipEntries(dirPathRegMode)).toThrow(/directory path.*regular-file UNIX mode/);

      // Entry 2 ("assets/app.js") given Windows/NTFS DOS directory attr 0x10 (hostOs=10) without trailing "/"
      const dosDirNoSlash = new Uint8Array(buf);
      const dosDirDv = new DataView(dosDirNoSlash.buffer);
      dosDirDv.setUint16(cdOffset + cd1Len + 4, (10 << 8) | 20, true);
      dosDirDv.setUint32(cdOffset + cd1Len + 38, 0x10, true);
      expect(() => readZipEntries(dosDirNoSlash)).toThrow(/directory-mode entry.*missing trailing/);
    }

    // [DEF-12c] extractZipSafe must not create destDir when archive validation fails
    withTempDir('ashtide-rel-zip-atomic-', (dir) => {
      const neverCreate = join(dir, 'should-not-exist');
      expect(() => extractZipSafe(new Uint8Array([1, 2, 3]), neverCreate)).toThrow(
        /Invalid ZIP archive/,
      );
      expect(existsSync(neverCreate)).toBe(false);
    });
  });

  it('[DEF-01 & DEF-02] changelog.ts supports SemVer "+" tags and fails fast on nonexistent explicit toRef', () => {
    withTempDir('ashtide-rel-audit-chg-', (repoDir) => {
      runGitIn(repoDir, ['init', '-b', 'main']);
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );

      // Unborn repo with default toRef gracefully returns unavailable
      const unborn = readGitCommits(repoDir);
      expect(unborn.available).toBe(false);
      expect(unborn.commits).toEqual([]);

      const commit = (file: string, content: string, msg: string, epochSec: number): void => {
        writeFileSync(join(repoDir, file), content, 'utf8');
        runGitIn(repoDir, ['add', '.']);
        runGitIn(
          repoDir,
          [
            '-c',
            'user.name=Test',
            '-c',
            'user.email=test@ashtide.local',
            '-c',
            'commit.gpgsign=false',
            'commit',
            '-m',
            msg,
          ],
          {
            GIT_AUTHOR_DATE: `${epochSec} +0000`,
            GIT_COMMITTER_DATE: `${epochSec} +0000`,
          },
        );
      };

      commit('a.txt', '1\n', 'feat(sim): first commit', 1_740_000_000);
      runGitIn(repoDir, ['tag', 'v0.1.0+rc1']);
      commit('a.txt', '2\n', 'feat(release): second commit', 1_740_003_600);

      // DEF-01: "+" SemVer tag accepted by validateGitRef & auto-discovered by readGitCommits
      expect(validateGitRef('v0.1.0+rc1', 'from')).toBe('v0.1.0+rc1');
      const autoSincePlusTag = readGitCommits(repoDir, { toRef: 'HEAD' });
      expect(autoSincePlusTag.available).toBe(true);
      expect(autoSincePlusTag.fromRef).toBe('v0.1.0+rc1');
      expect(autoSincePlusTag.commits).toHaveLength(1);
      expect(autoSincePlusTag.commits[0]?.subject).toBe('feat(release): second commit');

      // DEF-02: Nonexistent explicit toRef throws instead of silently returning empty commits
      expect(() => readGitCommits(repoDir, { toRef: 'v9.9.9-does-not-exist' })).toThrow(
        /Failed to resolve git to-ref/,
      );

      // DEF-07: runChangelogCli writes markdown file cleanly
      const notesOut = join(repoDir, 'out', 'NOTES.md');
      expect(runChangelogCli(['--mode=release-notes', `--write=${notesOut}`], repoDir)).toBe(0);
      expect(readFileSync(notesOut, 'utf8')).toContain('feat(release): second commit');

      // [Audit e576ecf1 P2-1] runChangelogCli --write MUST reject directories, trailing slashes,
      // file-as-parent, leaf symlinks/junctions, and parent symlink/junction traversal (both new & existing target)!
      const existingDir = join(repoDir, 'existing-dir');
      mkdirSync(existingDir, { recursive: true });
      expect(() =>
        runChangelogCli(['--mode=release-notes', `--write=${existingDir}`], repoDir),
      ).toThrow(/Invalid --write path/i);

      expect(() =>
        runChangelogCli(['--mode=release-notes', '--write=notes-dir/'], repoDir),
      ).toThrow(/Invalid --write path/i);
      expect(existsSync(join(repoDir, 'notes-dir'))).toBe(false);

      // [Audit 91f022d9 P2] Trailing "." / ".." segments and bare Windows drive specs MUST be rejected before resolve()
      expect(() =>
        runChangelogCli(['--mode=release-notes', '--write=notes-dir/.'], repoDir),
      ).toThrow(/Invalid --write path/i);
      expect(existsSync(join(repoDir, 'notes-dir'))).toBe(false);

      const plainFile = join(repoDir, 'plain.txt');
      writeFileSync(plainFile, 'not a dir', 'utf8');
      expect(() =>
        runChangelogCli(['--mode=release-notes', '--write=plain.txt/NOTES.md'], repoDir),
      ).toThrow(/Invalid --write path/i);
      expect(() =>
        runChangelogCli(['--mode=release-notes', '--write=plain.txt/.'], repoDir),
      ).toThrow(/Invalid --write path/i);
      expect(() =>
        runChangelogCli(['--mode=release-notes', '--write=plain.txt/sub/..'], repoDir),
      ).toThrow(/Invalid --write path/i);
      expect(readFileSync(plainFile, 'utf8')).toBe('not a dir');
      if (process.platform === 'win32') {
        expect(() =>
          runChangelogCli(['--mode=release-notes', '--write=Q:'], repoDir),
        ).toThrow(/Invalid --write path/i);
      }
      // [Audit R47 P1 & R49 P1/P2] Drive-relative paths, device/verbatim prefixes, NUL/control chars,
      // colons/NTFS ADS streams, and Windows reserved device names must fail fast with distinct reasons
      for (const [unsafeWrite, reasonPattern] of [
        ['C:notes.md', /drive-relative/i],
        ['D:sub\\notes.md', /drive-relative/i],
        ['\\\\?\\C:\\tmp\\notes.md', /device or verbatim/i],
        ['\\\\.\\pipe\\notes.md', /device or verbatim/i],
        ['//?/D:/notes.md', /device or verbatim/i],
        ['notes\0.md', /control characters/i],
        ['notes\r.md', /control characters/i],
        ['NUL', /reserved device/i],
        ['CON.md', /reserved device/i],
        ['CON .md', /reserved device/i],
        ['sub/LPT1.md', /reserved device/i],
        ['COM1/notes.md', /reserved device/i],
        ['COM0.md', /reserved device/i],
        ['sub/LPT0.md', /reserved device/i],
        ['NUL:', /colon|alternate data stream|reserved device/i],
        ['CON:notes.md', /colon|alternate data stream|reserved device/i],
        ['notes.md:stream', /colon|alternate data stream/i],
        ['plain.txt:ads', /colon|alternate data stream/i],
      ] as const) {
        expect(
          () => runChangelogCli(['--mode=release-notes', `--write=${unsafeWrite}`], repoDir),
          `expected reject for ${JSON.stringify(unsafeWrite)}`,
        ).toThrow(/Invalid --write path/i);
        expect(
          () => runChangelogCli(['--mode=release-notes', `--write=${unsafeWrite}`], repoDir),
          `expected reason ${reasonPattern} for ${JSON.stringify(unsafeWrite)}`,
        ).toThrow(reasonPattern);
      }
      expect(runChangelogCli(['--mode=release-notes', '--write=CONTEST.md'], repoDir)).toBe(0);

      // [R193-4 P2] runChangelogCli MUST validate projectRoot via assertSafeBaseDir in BOTH --write and stdout modes
      for (const badRoot of ['', '   ', 'C:rel', '\\\\?\\C:\\tmp', '/tmp/\nevil'] as const) {
        expect(
          () => runChangelogCli(['--mode=release-notes', '--write=NOTES.md'], badRoot),
          `runChangelogCli --write should reject projectRoot=${JSON.stringify(badRoot)}`,
        ).toThrow(/Invalid baseDir/i);
        expect(
          () => runChangelogCli(['--mode=release-notes'], badRoot),
          `runChangelogCli stdout should reject projectRoot=${JSON.stringify(badRoot)}`,
        ).toThrow(/Invalid baseDir/i);
      }

      // [Audit R57 P2-1 + R193-3 P1] POSIX ambientBaseDir containing ':' or 'aux' must NOT break valid relative/in-base writes on non-Windows
      // (including genuine POSIX paths passed directly without host resolve() wrapping!),
      // while user-supplied colons/reserved devices are still blocked on all OSes and ambient hazards remain blocked on win32
      expect(assertSafeChangelogWritePath('NOTES.md', '/builds/org:ashtide', 'linux')).toBe(
        '/builds/org:ashtide/NOTES.md',
      );
      expect(assertSafeChangelogWritePath('NOTES.md', '/tmp/aux/ashtide', 'linux')).toBe(
        '/tmp/aux/ashtide/NOTES.md',
      );
      expect(
        assertSafeChangelogWritePath('/builds/org:ashtide/NOTES.md', '/builds/org:ashtide', 'linux'),
      ).toBe('/builds/org:ashtide/NOTES.md');
      expect(() =>
        assertSafeChangelogWritePath('plain.txt:ads', '/builds/org:ashtide', 'linux'),
      ).toThrow(/colon|alternate data stream/i);
      expect(() =>
        assertSafeChangelogWritePath('sub/CON/../safe.md', '/tmp/aux/ashtide', 'linux'),
      ).toThrow(/reserved device/i);
      expect(() =>
        assertSafeChangelogWritePath('../NUL', '/tmp/aux/ashtide', 'linux'),
      ).toThrow(/reserved device/i);
      // [Audit R62 + R191-2 + R191-R5-1 + R193-3] Targeting ambientBaseDir itself MUST fail as a directory (not silently succeed),
      // while strict ancestor or explicit leaf containing ':' / reserved device MUST still be rejected with colon/reserved error
      expect(() =>
        assertSafeChangelogWritePath('/builds/org:ashtide', '/builds/org:ashtide', 'linux'),
      ).toThrow(/path must refer to a file, not a directory/i);
      expect(() =>
        assertSafeChangelogWritePath('/tmp/aux', '/tmp/aux', 'linux'),
      ).toThrow(/path must refer to a file, not a directory/i);
      expect(() =>
        assertSafeChangelogWritePath('/builds/org:ashtide', '/builds/org:ashtide/ashtide', 'linux'),
      ).toThrow(/colon|alternate data stream/i);
      expect(() =>
        assertSafeChangelogWritePath('/tmp/aux', '/tmp/aux/ashtide', 'linux'),
      ).toThrow(/reserved device/i);
      expect(() =>
        assertSafeChangelogWritePath('NOTES.md', '/builds/org:ashtide', 'win32'),
      ).toThrow(/Invalid baseDir/i);
      expect(() =>
        assertSafeChangelogWritePath('NOTES.md', '/tmp/aux/ashtide', 'win32'),
      ).toThrow(/Invalid baseDir/i);
      expect(() =>
        assertSafeChangelogWritePath('NOTES.md', 'C:\\repo\\CON', 'win32'),
      ).toThrow(/Invalid baseDir/i);
      expect(() =>
        assertSafeChangelogWritePath('NOTES.md', 'C:\\repo\\foo::$DATA', 'win32'),
      ).toThrow(/Invalid baseDir/i);
      expect(() =>
        assertSafeChangelogWritePath('NOTES.md', 'C:\\repo\\COM\u00b9', 'win32'),
      ).toThrow(/Invalid baseDir/i);
      expect(() =>
        assertSafeChangelogWritePath('C:\\repo\\ASHTIDE', 'C:\\repo\\ashtide', 'win32'),
      ).toThrow(/path must refer to a file, not a directory/i);
      // [R211-1 & R211-4] Positive cross-OS win32 write path under mocked Linux must return cleanly without host FS probe
      expect(
        assertSafeChangelogWritePath('C:\\repo\\ashtide\\notes.md', 'C:\\repo\\ashtide', 'win32'),
      ).toBe('C:\\repo\\ashtide\\notes.md');

      // [R193-R6-1 P2] Relative baseDir under platform='linux' on Windows MUST NOT corrupt via posix.resolve(cwd),
      // and backslash segments under genuine POSIX base MUST stay POSIX without injecting a Windows drive letter
      const relBaseOut = assertSafeChangelogWritePath('NOTES.md', 'relative-workspace', 'linux');
      expect(relBaseOut).toBe(resolve('relative-workspace', 'NOTES.md'));
      expect(resolveForPathPlatform('linux', '/builds/org:ashtide', 'sub\\NOTES.md')).toBe(
        '/builds/org:ashtide/sub\\NOTES.md',
      );
      // [R202-1 P1] Untrusted UNC/Windows trailing arg under POSIX base MUST NOT hijack dispatch into Windows path.resolve()
      expect(
        resolveForPathPlatform('linux', '/builds/org:ashtide', '\\\\server\\share\\notes.md'),
      ).toBe('/builds/org:ashtide/\\\\server\\share\\notes.md');
      expect(
        assertSafeChangelogWritePath('\\\\server\\share\\notes.md', '/builds/org:ashtide', 'linux'),
      ).toBe('/builds/org:ashtide/\\\\server\\share\\notes.md');
      expect(resolveForPathPlatform('linux', '/builds/org:ashtide', 'C:\\evil.txt')).toBe(
        '/builds/org:ashtide/C:\\evil.txt',
      );
      expect(() =>
        assertSafeChangelogWritePath('C:\\evil.txt', '/builds/org:ashtide', 'linux'),
      ).toThrow(/colon|alternate data stream/i);

      // Unprivileged Windows junction / POSIX dir-symlink parent & leaf tests
      withTempDir('ashtide-rel-chg-outside-', (outsideDir) => {
        const outsideExisting = join(outsideDir, 'EXISTING.md');
        writeFileSync(outsideExisting, 'ORIGINAL_SECRET', 'utf8');
        const linkPath = join(repoDir, 'out-link');
        symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

        // Leaf junction
        expect(() =>
          runChangelogCli(['--mode=release-notes', '--write=out-link'], repoDir),
        ).toThrow(/Invalid --write path/i);

        // Parent junction with nonexistent target leaf
        expect(() =>
          runChangelogCli(['--mode=release-notes', '--write=out-link/NEW_NOTES.md'], repoDir),
        ).toThrow(/Invalid --write path/i);
        expect(existsSync(join(outsideDir, 'NEW_NOTES.md'))).toBe(false);

        // Parent junction with existing target regular file
        expect(() =>
          runChangelogCli(['--mode=release-notes', '--write=out-link/EXISTING.md'], repoDir),
        ).toThrow(/Invalid --write path/i);
        expect(readFileSync(outsideExisting, 'utf8')).toBe('ORIGINAL_SECRET');
      });
    });
  }, 30_000);

  it('[DEF-03, DEF-04, DEF-08, DEF-11, DEF-13] package/verify enforce symlink integrity, meta parity, reserved subdirs, completeness & uppercase checksums', async () => {
    // [DEF-13b] parseChecksumsFile accepts standard uppercase SHA-256 digests and normalizes to lowercase
    expect(parseChecksumsFile(`${'A'.repeat(64)}  index.html\n`)).toEqual([
      { relativePath: 'index.html', sha256: 'a'.repeat(64) },
    ]);

    await withTempDirAsync('ashtide-rel-audit-pkg-', async (repoDir) => {
      runGitIn(repoDir, ['init', '-b', 'main']);
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );
      runGitIn(repoDir, ['add', '.']);
      runGitIn(
        repoDir,
        [
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@ashtide.local',
          '-c',
          'commit.gpgsign=false',
          'commit',
          '-m',
          'feat(release): seed audit pkg repo',
        ],
        {
          GIT_AUTHOR_DATE: '1740000000 +0000',
          GIT_COMMITTER_DATE: '1740000000 +0000',
        },
      );

      const identity = resolveBuildIdentity(repoDir, { env: {} });
      const distDir = join(repoDir, 'dist');
      makeFakeDist(distDir, identity.versionTag, identity.git.shortSha, identity.buildDateIso);

      // [DEF-08] Subdirectory colliding with reserved metadata filename rejected before touching stageDir
      const dirCollideDist = join(repoDir, 'dist-dir-collide');
      makeFakeDist(dirCollideDist, identity.versionTag, identity.git.shortSha, identity.buildDateIso);
      mkdirSync(join(dirCollideDist, 'README.txt'), { recursive: true });
      writeFileSync(join(dirCollideDist, 'README.txt', 'nested.txt'), 'boom', 'utf8');
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir: dirCollideDist,
          releaseDir: join(repoDir, 'rel-dir-collide'),
          identity,
        }),
      ).toThrow(/collides with reserved release metadata/);

      // [DEF-08b & R175-1] Canonical symlink/junction overlap between stageDir and distDir must be rejected BEFORE wiping distDir:
      // - External symlink releaseDir outside projectRoot is rejected immediately by resolveOutDirSafe (R175-1)
      // - Symlinked ambient projectRoot whose lexical stageDir aliases real distDir is rejected by canonical overlap guard (DEF-08b)
      withTempDir('ashtide-rel-canon-overlap-', (extRoot) => {
        const realRelBase = join(extRoot, 'real-root', 'work', 'release');
        const realOverlapDist = join(realRelBase, identity.artifactSlug);
        makeFakeDist(realOverlapDist, identity.versionTag, identity.git.shortSha, identity.buildDateIso);
        const linkRoot = join(extRoot, 'link-root');
        symlinkSync(
          join(extRoot, 'real-root'),
          linkRoot,
          process.platform === 'win32' ? 'junction' : 'dir',
        );
        expect(() =>
          assembleReleasePackage(repoDir, {
            distDir: realOverlapDist,
            releaseDir: join(linkRoot, 'work', 'release'),
            identity,
          }),
        ).toThrow(/traversing symbolic link/i);
        expect(() =>
          assembleReleasePackage(join(linkRoot, 'work'), {
            distDir: realOverlapDist,
            releaseDir: 'release',
            identity,
          }),
        ).toThrow(/must not overlap dist directory/);
        // distDir files must remain intact (not wiped!)
        expect(existsSync(join(realOverlapDist, 'index.html'))).toBe(true);
      });

      // [DEF-04a] assembleReleasePackage rejects index.html meta mismatch vs identity/releaseTagOverride
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: join(repoDir, 'rel-tag-drift'),
          releaseTagOverride: 'v9.9.9',
        }),
      ).toThrow(/meta\[name="ashtide-version"\] mismatch/);

      // Assemble clean package for downstream verification tests
      const releaseDir = join(repoDir, 'rel-clean');
      const pkg = assembleReleasePackage(repoDir, { distDir, releaseDir, identity });

      // [DEF-13b] Uppercase .zip.sha256 sidecar passes verifyReleaseArtifact
      writeFileSync(
        pkg.zipSha256Path,
        `${pkg.zipSha256.toUpperCase()}  ${pkg.zipFileName}\n`,
        'utf8',
      );
      const upperSidecarRes = await verifyReleaseArtifact({
        zipPath: pkg.zipPath,
        skipBrowser: true,
      });
      expect(upperSidecarRes.ok).toBe(true);
      expect(upperSidecarRes.zipSha256Verified).toBe(true);

      // [DEF-07] findLatestReleaseZip & runVerifyCli & resolveChromeExecutable
      expect(findLatestReleaseZip(releaseDir)).toBe(pkg.zipPath);
      expect(findLatestReleaseZip(join(repoDir, 'no-such-release-dir'))).toBeNull();
      expect(
        await runVerifyCli([`--zip=${pkg.zipPath}`, '--skip-browser', '--json'], repoDir),
      ).toBe(0);
      expect(() => resolveChromeExecutable(join(repoDir, 'missing-chrome.exe'))).toThrow(
        /Explicit Chrome executable not found/,
      );

      // [DEF-03] Rogue symlink/junction planted inside package directory fails checksum & artifact verification
      const outsideSecret = join(repoDir, 'outside-secret');
      mkdirSync(outsideSecret, { recursive: true });
      writeFileSync(join(outsideSecret, 'leak.txt'), 'secret', 'utf8');
      const rogueLink = join(pkg.stageDir, 'rogue-link');
      symlinkSync(outsideSecret, rogueLink, process.platform === 'win32' ? 'junction' : 'dir');
      const linkChk = verifyDirectoryChecksums(pkg.stageDir);
      expect(linkChk.ok).toBe(false);
      expect(linkChk.errors.some((e) => e.includes('rogue-link'))).toBe(true);
      const linkVerify = await verifyReleaseArtifact({ dirPath: pkg.stageDir, skipBrowser: true });
      expect(linkVerify.ok).toBe(false);
      rmSync(rogueLink, { recursive: true, force: true });

      // [DEF-03] Symlink inside dist/ is rejected before packaging
      const symlinkDist = join(repoDir, 'dist-with-link');
      makeFakeDist(symlinkDist, identity.versionTag, identity.git.shortSha, identity.buildDateIso);
      symlinkSync(
        outsideSecret,
        join(symlinkDist, 'assets', 'linked-dir'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir: symlinkDist,
          releaseDir: join(repoDir, 'rel-symlink-dist'),
          identity,
        }),
      ).toThrow(/symlinks or special files/);

      // [DEF-03] Symlink/junction CHECKSUMS.sha256 pointing outside package directory is unconditionally rejected (works unprivileged on Windows via junction)
      const linkedManifestDir = join(repoDir, 'pkg-linked-checksums');
      mkdirSync(linkedManifestDir, { recursive: true });
      writeFileSync(join(linkedManifestDir, 'index.html'), '<html></html>', 'utf8');
      symlinkSync(
        outsideSecret,
        join(linkedManifestDir, CHECKSUMS_FILENAME),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const junctionManifestRes = verifyDirectoryChecksums(linkedManifestDir);
      expect(junctionManifestRes.ok).toBe(false);
      expect(junctionManifestRes.errors.some((e) => e.includes('Unsafe symlink'))).toBe(true);

      // Case-mismatched checksum manifest filename (e.g. lowercase checksums.sha256 on Windows NTFS) must fail deterministically
      const wrongCaseManifestDir = join(repoDir, 'pkg-lowercase-checksums');
      mkdirSync(wrongCaseManifestDir, { recursive: true });
      writeFileSync(join(wrongCaseManifestDir, 'index.html'), '<html></html>', 'utf8');
      writeFileSync(
        join(wrongCaseManifestDir, CHECKSUMS_FILENAME.toLowerCase()),
        formatChecksumsFile([
          {
            relativePath: 'index.html',
            sha256: createHash('sha256').update('<html></html>', 'utf8').digest('hex'),
          },
        ]),
        'utf8',
      );
      const wrongCaseRes = verifyDirectoryChecksums(wrongCaseManifestDir);
      expect(wrongCaseRes.ok).toBe(false);
      expect(wrongCaseRes.errors.some((e) => e.includes('Missing checksum manifest'))).toBe(true);

      // parseChecksumsFile rejects Windows drive prefixes and ASCII control chars
      expect(() => parseChecksumsFile(`${'a'.repeat(64)}  C:/Windows/win.ini\n`)).toThrow(
        /Unsafe path in CHECKSUMS\.sha256/,
      );
      expect(() => parseChecksumsFile(`${'a'.repeat(64)}  bad\x07path.js\n`)).toThrow(
        /Unsafe path in CHECKSUMS\.sha256/,
      );

      // Invalid checksumsFileName values (including drive-relative Windows paths) must be rejected deterministically
      for (const badName of [
        '',
        '.',
        '..',
        '../CHECKSUMS.sha256',
        'sub/CHECKSUMS.sha256',
        'C:CHECKSUMS.sha256',
      ]) {
        const badNameRes = verifyDirectoryChecksums(pkg.stageDir, badName);
        expect(badNameRes.ok).toBe(false);
        expect(badNameRes.errors.some((e) => e.includes('Invalid checksum manifest filename'))).toBe(
          true,
        );
      }

      // [DEF-10 & DEF-13a] Pure URL prefix / origin / port-80 normalization / >16 KiB Chrome stderr DevTools endpoint tracker
      expect(
        isExpectedJsBundleUrl(
          'http://127.0.0.1:16819/assets/index-abc.js?v=1',
          'http://127.0.0.1:16819/assets/',
        ),
      ).toBe(true);
      expect(
        isExpectedJsBundleUrl(
          'http://127.0.0.1/ashtide-playtest/assets/chunk.mjs',
          'http://127.0.0.1:80/ashtide-playtest/assets/',
        ),
      ).toBe(true);
      expect(
        isExpectedJsBundleUrl(
          'http://127.0.0.1:16819/assets/style.css',
          'http://127.0.0.1:16819/assets/',
        ),
      ).toBe(false);
      // Finding #1 parity: non-trailing-slash prefix must NOT match sibling directory, and blob:/opaque origins must NOT false-positive
      expect(
        isExpectedJsBundleUrl(
          'http://127.0.0.1:16819/assets-evil/app.js',
          'http://127.0.0.1:16819/assets',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'blob:http://127.0.0.1:16819/550e8400-e29b-41d4-a716-446655440000',
          'http://127.0.0.1:16819',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'data:text/plain,hi',
          'about:blank',
          'about:blank',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/ashtide-playtest-other/app.js',
          'http://127.0.0.1:16819',
          'http://127.0.0.1:16819/ashtide-playtest',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/assets/leak.js',
          'http://127.0.0.1:16819',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1/ashtide-playtest/assets/app.js',
          'http://127.0.0.1:80',
          'http://127.0.0.1:80/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1/assets/leak-port80.js',
          'http://127.0.0.1:80',
          'http://127.0.0.1:80/ashtide-playtest/',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/assets/other.js',
          'http://127.0.0.1:1681',
          'http://127.0.0.1:1681/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        parseDevToolsEndpoint('DevTools listening on ws://[::1]:9222/devtools/browser/abc'),
      ).toEqual({ host: '[::1]', port: 9222 });
      expect(
        parseDevToolsEndpoint('DevTools listening on ws://127.0.0.1:45123/devtools/browser/abc'),
      ).toEqual({ host: '127.0.0.1', port: 45123 });
      expect(parseDevToolsEndpoint('unrelated stderr output')).toBeNull();

      // Chrome stderr tracker finds DevTools endpoint even after >24 KiB noise, invalid-port poisoning (99999), and split across chunk boundaries
      const tracker = createChromeStderrTracker(16_384);
      expect(tracker.push('X'.repeat(24_000))).toBeNull();
      expect(tracker.push('DevTools listening on ws://127.0.0.1:99999/devtools/browser/bad\n')).toBeNull();
      expect(tracker.push('DevTools listening on ws://127.0.0.1:')).toBeNull();
      expect(tracker.push('51234/devtools/browser/xyz\n')).toEqual({
        host: '127.0.0.1',
        port: 51234,
      });
      expect(tracker.getTail().length).toBeLessThanOrEqual(16_384);

      // Finding #8: resolveStaticRequestFile strips #fragment before ?query, rejects CRLF query with 400, and normalizes subpath without trailing slash
      expect(
        resolveStaticRequestFile(pkg.stageDir, '/ashtide-playtest#frag?injected=1', '/ashtide-playtest/'),
      ).toEqual({ status: 301, location: '/ashtide-playtest/' });
      expect(
        resolveStaticRequestFile(pkg.stageDir, '/ashtide-playtest?x=1\r\nSet-Cookie: a=1', '/ashtide-playtest/'),
      ).toEqual({ status: 400 });
      expect(
        resolveStaticRequestFile(pkg.stageDir, '/ashtide-playtes', '/ashtide-playtest'),
      ).toEqual({ status: 404 });
      expect(
        resolveStaticRequestFile(pkg.stageDir, '/ashtide-playtest-other/index.html', '/ashtide-playtest'),
      ).toEqual({ status: 404 });

      // runVerifyCli --json emits valid structured JSON for BOTH passing ZIP and corrupt ZIP (exit 1)
      const corruptZipPath = join(repoDir, 'corrupt-playable.zip');
      writeFileSync(corruptZipPath, new Uint8Array([1, 2, 3, 4]), 'utf8');
      const capturedLogs: string[] = [];
      const origConsoleLog = console.log;
      console.log = (...args: unknown[]) => {
        capturedLogs.push(args.map(String).join(' '));
      };
      let okVerifyExit = 1;
      let corruptVerifyExit = 0;
      try {
        okVerifyExit = await runVerifyCli([`--zip=${pkg.zipPath}`, '--skip-browser', '--json'], repoDir);
        const okParsed = JSON.parse(capturedLogs.join('\n')) as { readonly ok: boolean; readonly checksumsOk: boolean };
        expect(okParsed.ok).toBe(true);
        expect(okParsed.checksumsOk).toBe(true);

        capturedLogs.length = 0;
        corruptVerifyExit = await runVerifyCli([`--zip=${corruptZipPath}`, '--skip-browser', '--json'], repoDir);
      } finally {
        console.log = origConsoleLog;
      }
      expect(okVerifyExit).toBe(0);
      expect(corruptVerifyExit).toBe(1);
      const corruptParsed = JSON.parse(capturedLogs.join('\n')) as {
        readonly ok: boolean;
        readonly errors: readonly string[];
      };
      expect(corruptParsed.ok).toBe(false);
      expect(corruptParsed.errors.some((e) => e.includes('ZIP extraction failed'))).toBe(true);

      // [DEF-04b] Offline verifyReleaseArtifact catches index.html meta drift vs build-info.json
      const metaDriftDir = join(repoDir, 'pkg-meta-drift');
      mkdirSync(join(metaDriftDir, 'assets'), { recursive: true });
      const driftedHtml = [
        '<!doctype html><html><head>',
        '<meta name="ashtide-version" content="v0.0.1+wrong00">',
        `<meta name="ashtide-commit" content="${identity.git.shortSha}">`,
        `<meta name="ashtide-build-epoch" content="${identity.buildDateIso}">`,
        '<script type="module" src="./assets/index-abc123.js"></script>',
        '</head><body><div id="app"></div></body></html>',
      ].join('\n');
      const jsContent = 'console.log("ashtide");\n';
      writeFileSync(join(metaDriftDir, 'index.html'), driftedHtml, 'utf8');
      writeFileSync(join(metaDriftDir, 'assets', 'index-abc123.js'), jsContent, 'utf8');
      const driftHtmlSha = createHash('sha256').update(driftedHtml, 'utf8').digest('hex');
      const driftJsSha = createHash('sha256').update(jsContent, 'utf8').digest('hex');
      const driftFiles = [
        { relativePath: 'assets/index-abc123.js', bytes: TEXT_ENCODER.encode(jsContent).byteLength, gzipBytes: 0, sha256: driftJsSha },
        { relativePath: 'index.html', bytes: TEXT_ENCODER.encode(driftedHtml).byteLength, gzipBytes: 0, sha256: driftHtmlSha },
      ];
      const driftBuildInfo = {
        ...pkg.buildInfo,
        distTotalBytes: driftFiles[0]!.bytes + driftFiles[1]!.bytes,
        distTotalGzipBytes: 0,
        distManifestSha256: computeInventoryManifestSha256(driftFiles),
        files: driftFiles.map((f) => ({ path: f.relativePath, bytes: f.bytes, gzipBytes: 0, sha256: f.sha256 })),
      };
      const driftBuildInfoText = `${JSON.stringify(driftBuildInfo, null, 2)}\n`;
      writeFileSync(join(metaDriftDir, BUILD_INFO_FILENAME), driftBuildInfoText, 'utf8');
      writeFileSync(
        join(metaDriftDir, CHECKSUMS_FILENAME),
        formatChecksumsFile([
          { relativePath: 'assets/index-abc123.js', sha256: driftJsSha },
          { relativePath: BUILD_INFO_FILENAME, sha256: createHash('sha256').update(driftBuildInfoText, 'utf8').digest('hex') },
          { relativePath: 'index.html', sha256: driftHtmlSha },
        ]),
        'utf8',
      );
      const driftVerify = await verifyReleaseArtifact({ dirPath: metaDriftDir, skipBrowser: true });
      expect(driftVerify.ok).toBe(false);
      expect(driftVerify.errors.some((e) => e.includes('ashtide-version'))).toBe(true);

      // [DEF-11] build-info.json omitting a dist file present in package directory fails verification
      const omittedDir = join(repoDir, 'pkg-omitted-file');
      mkdirSync(join(omittedDir, 'assets'), { recursive: true });
      const cleanHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
      writeFileSync(join(omittedDir, 'index.html'), cleanHtml, 'utf8');
      writeFileSync(join(omittedDir, 'assets', 'index-abc123.js'), jsContent, 'utf8');
      writeFileSync(join(omittedDir, 'assets', 'untracked.js'), 'console.log("unlisted");\n', 'utf8');
      const cleanHtmlSha = createHash('sha256').update(cleanHtml, 'utf8').digest('hex');
      const untrackedSha = createHash('sha256').update('console.log("unlisted");\n', 'utf8').digest('hex');
      const partialFiles = [
        { relativePath: 'assets/index-abc123.js', bytes: TEXT_ENCODER.encode(jsContent).byteLength, gzipBytes: 0, sha256: driftJsSha },
        { relativePath: 'index.html', bytes: TEXT_ENCODER.encode(cleanHtml).byteLength, gzipBytes: 0, sha256: cleanHtmlSha },
      ];
      const partialBuildInfo = {
        ...pkg.buildInfo,
        distTotalBytes: partialFiles[0]!.bytes + partialFiles[1]!.bytes,
        distTotalGzipBytes: 0,
        distManifestSha256: computeInventoryManifestSha256(partialFiles),
        files: partialFiles.map((f) => ({ path: f.relativePath, bytes: f.bytes, gzipBytes: 0, sha256: f.sha256 })),
      };
      const partialBuildInfoText = `${JSON.stringify(partialBuildInfo, null, 2)}\n`;
      writeFileSync(join(omittedDir, BUILD_INFO_FILENAME), partialBuildInfoText, 'utf8');
      writeFileSync(
        join(omittedDir, CHECKSUMS_FILENAME),
        formatChecksumsFile([
          { relativePath: 'assets/index-abc123.js', sha256: driftJsSha },
          { relativePath: 'assets/untracked.js', sha256: untrackedSha },
          { relativePath: BUILD_INFO_FILENAME, sha256: createHash('sha256').update(partialBuildInfoText, 'utf8').digest('hex') },
          { relativePath: 'index.html', sha256: cleanHtmlSha },
        ]),
        'utf8',
      );
      const omittedVerify = await verifyReleaseArtifact({ dirPath: omittedDir, skipBrowser: true });
      expect(omittedVerify.ok).toBe(false);
      expect(omittedVerify.errors.some((e) => e.includes('assets/untracked.js'))).toBe(true);

      // [DEF-11b] Subdirectory named after a reserved metadata file (e.g. KNOWN_ISSUES.md/injected.js) must NOT bypass build-info.json completeness
      const reservedSubdirPkg = join(repoDir, 'pkg-reserved-subdir-bypass');
      mkdirSync(join(reservedSubdirPkg, 'assets'), { recursive: true });
      mkdirSync(join(reservedSubdirPkg, KNOWN_ISSUES_FILENAME), { recursive: true });
      writeFileSync(join(reservedSubdirPkg, 'index.html'), cleanHtml, 'utf8');
      writeFileSync(join(reservedSubdirPkg, 'assets', 'index-abc123.js'), jsContent, 'utf8');
      const injectedJs = 'console.log("injected");\n';
      writeFileSync(join(reservedSubdirPkg, KNOWN_ISSUES_FILENAME, 'injected.js'), injectedJs, 'utf8');
      const injectedSha = createHash('sha256').update(injectedJs, 'utf8').digest('hex');
      writeFileSync(join(reservedSubdirPkg, BUILD_INFO_FILENAME), partialBuildInfoText, 'utf8');
      writeFileSync(
        join(reservedSubdirPkg, CHECKSUMS_FILENAME),
        formatChecksumsFile([
          { relativePath: 'assets/index-abc123.js', sha256: driftJsSha },
          { relativePath: BUILD_INFO_FILENAME, sha256: createHash('sha256').update(partialBuildInfoText, 'utf8').digest('hex') },
          { relativePath: 'index.html', sha256: cleanHtmlSha },
          { relativePath: `${KNOWN_ISSUES_FILENAME}/injected.js`, sha256: injectedSha },
        ]),
        'utf8',
      );
      const reservedSubdirVerify = await verifyReleaseArtifact({
        dirPath: reservedSubdirPkg,
        skipBrowser: true,
      });
      expect(reservedSubdirVerify.ok).toBe(false);
      expect(
        reservedSubdirVerify.errors.some((e) =>
          e.includes(`${KNOWN_ISSUES_FILENAME}/injected.js`),
        ),
      ).toBe(true);

      // Case-mismatched path in build-info.json must fail identically on Windows (NTFS) and POSIX
      const caseMismatchDir = join(repoDir, 'pkg-case-mismatch');
      mkdirSync(join(caseMismatchDir, 'assets'), { recursive: true });
      writeFileSync(join(caseMismatchDir, 'index.html'), cleanHtml, 'utf8');
      writeFileSync(join(caseMismatchDir, 'assets', 'index-abc123.js'), jsContent, 'utf8');
      const caseWrongFiles = [
        { relativePath: 'assets/Index-abc123.js', bytes: TEXT_ENCODER.encode(jsContent).byteLength, gzipBytes: 0, sha256: driftJsSha },
        { relativePath: 'index.html', bytes: TEXT_ENCODER.encode(cleanHtml).byteLength, gzipBytes: 0, sha256: cleanHtmlSha },
      ];
      const caseWrongBuildInfo = {
        ...pkg.buildInfo,
        distTotalBytes: caseWrongFiles[0]!.bytes + caseWrongFiles[1]!.bytes,
        distTotalGzipBytes: 0,
        distManifestSha256: computeInventoryManifestSha256(caseWrongFiles),
        files: caseWrongFiles.map((f) => ({ path: f.relativePath, bytes: f.bytes, gzipBytes: 0, sha256: f.sha256 })),
      };
      const caseWrongBuildInfoText = `${JSON.stringify(caseWrongBuildInfo, null, 2)}\n`;
      writeFileSync(join(caseMismatchDir, BUILD_INFO_FILENAME), caseWrongBuildInfoText, 'utf8');
      writeFileSync(
        join(caseMismatchDir, CHECKSUMS_FILENAME),
        formatChecksumsFile([
          { relativePath: 'assets/index-abc123.js', sha256: driftJsSha },
          { relativePath: BUILD_INFO_FILENAME, sha256: createHash('sha256').update(caseWrongBuildInfoText, 'utf8').digest('hex') },
          { relativePath: 'index.html', sha256: cleanHtmlSha },
        ]),
        'utf8',
      );
      const caseMismatchVerify = await verifyReleaseArtifact({
        dirPath: caseMismatchDir,
        skipBrowser: true,
      });
      expect(caseMismatchVerify.ok).toBe(false);
      expect(caseMismatchVerify.errors.some((e) => e.includes('case mismatch'))).toBe(true);

      // build-info.json drive-prefix path & lowercase BUILD-INFO.JSON without CHECKSUMS.sha256 must fail deterministically
      const drivePathDir = join(repoDir, 'pkg-drive-path');
      mkdirSync(drivePathDir, { recursive: true });
      writeFileSync(join(drivePathDir, 'index.html'), cleanHtml, 'utf8');
      writeFileSync(
        join(drivePathDir, BUILD_INFO_FILENAME),
        JSON.stringify({
          ...pkg.buildInfo,
          files: [{ path: 'C:/Windows/win.ini', bytes: 1, gzipBytes: 0, sha256: 'a'.repeat(64) }],
        }),
        'utf8',
      );
      const drivePathVerify = await verifyReleaseArtifact({ dirPath: drivePathDir, skipBrowser: true });
      expect(drivePathVerify.ok).toBe(false);
      expect(drivePathVerify.errors.some((e) => e.includes('unsafe file path'))).toBe(true);

      const upperBuildInfoDir = join(repoDir, 'pkg-upper-build-info');
      mkdirSync(upperBuildInfoDir, { recursive: true });
      writeFileSync(join(upperBuildInfoDir, 'index.html'), cleanHtml, 'utf8');
      writeFileSync(join(upperBuildInfoDir, 'BUILD-INFO.JSON'), partialBuildInfoText, 'utf8');
      const upperBuildInfoVerify = await verifyReleaseArtifact({
        dirPath: upperBuildInfoDir,
        skipBrowser: true,
      });
      expect(upperBuildInfoVerify.ok).toBe(false);
      expect(
        upperBuildInfoVerify.errors.some((e) => e.includes(`Missing ${BUILD_INFO_FILENAME}`)),
      ).toBe(true);
    });
  }, 30_000);

  it('[DEF-05 & DEF-07] runReleasePipeline handles build exceptions cleanly in --json mode & raw HTTP server enforces 403/400/HEAD', async () => {
    await withTempDirAsync('ashtide-rel-audit-cli-', async (repoDir) => {
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );

      // [DEF-05] runReleasePipeline catches verifyReproducibleBuild throws & emits structured JSON in CLI
      const badDistReport = await runReleasePipeline(
        repoDir,
        parseReleaseCliArgs(['--skip-checks', '--dist-dir=src']),
      );
      expect(badDistReport.ok).toBe(false);
      expect(badDistReport.gates.at(-1)?.name).toBe('reproducible-build');
      expect(badDistReport.gates.at(-1)?.ok).toBe(false);
      expect(badDistReport.errors.some((e) => e.includes('protected repository path'))).toBe(true);
      expect(formatReleasePipelineReport(badDistReport)).toContain('FAIL');

      const cliBadJson = spawnSync(
        process.execPath,
        [resolve(CONFIG_ROOT, 'tools/release/cli.ts'), '--skip-checks', '--dist-dir=src', '--json'],
        {
          cwd: CONFIG_ROOT,
          encoding: 'utf8',
          stdio: 'pipe',
          windowsHide: true,
          timeout: 30_000,
        },
      );
      expect(cliBadJson.status).toBe(1);
      const parsedBadJson = JSON.parse(String(cliBadJson.stdout ?? '')) as {
        readonly ok: boolean;
        readonly errors: readonly string[];
      };
      expect(parsedBadJson.ok).toBe(false);
      expect(parsedBadJson.errors.some((e) => e.includes('protected repository path'))).toBe(true);

      // runReleaseCli --json catches argument parse errors & emits structured JSON on stdout
      const cliArgLogs: string[] = [];
      const origCliLog = console.log;
      console.log = (...args: unknown[]) => {
        cliArgLogs.push(args.map(String).join(' '));
      };
      let badPortExit = 0;
      try {
        badPortExit = await runReleaseCli(['--port=0', '--json'], repoDir);
      } finally {
        console.log = origCliLog;
      }
      expect(badPortExit).toBe(1);
      const parsedBadPort = JSON.parse(cliArgLogs.join('\n')) as {
        readonly ok: boolean;
        readonly errors: readonly string[];
      };
      expect(parsedBadPort.ok).toBe(false);
      expect(parsedBadPort.errors.some((e) => e.includes('Invalid --port'))).toBe(true);
    });

    // [DEF-07] Raw wire-level HTTP check (bypassing WHATWG fetch URL normalization) asserts exact 403, HEAD 200 + content-length, malformed URI 400, subpath index 200
    await withTempDirAsync('ashtide-rel-http-raw-', async (rootDir) => {
      const pkgDir = join(rootDir, 'pkg');
      mkdirSync(join(pkgDir, 'assets'), { recursive: true });
      writeFileSync(join(pkgDir, 'index.html'), '<h1>Ashtide</h1>', 'utf8');
      writeFileSync(join(rootDir, 'secret.txt'), 'top-secret', 'utf8');

      const rawReq = (
        port: number,
        method: string,
        rawPath: string,
      ): Promise<{
        readonly statusCode: number;
        readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
        readonly body: string;
      }> =>
        new Promise((resolveReq, rejectReq) => {
          const req = httpRequest(
            { host: '127.0.0.1', port, method, path: rawPath },
            (res) => {
              let body = '';
              res.on('data', (chunk) => {
                body += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
              });
              res.once('end', () =>
                resolveReq({ statusCode: res.statusCode ?? 0, headers: res.headers, body }),
              );
              res.once('error', rejectReq);
            },
          );
          req.once('error', rejectReq);
          req.end();
        });

      const server = await startStaticReleaseServer(pkgDir, 0, '/ashtide-playtest/');
      try {
        const rawTrav = await rawReq(server.port, 'GET', '/%2e%2e/secret.txt');
        expect(rawTrav.statusCode).toBe(403);
        expect(rawTrav.body).not.toContain('top-secret');

        const badPercent = await rawReq(server.port, 'GET', '/%E0%A4%A');
        expect(badPercent.statusCode).toBe(400);

        const headRoot = await rawReq(server.port, 'HEAD', '/');
        expect(headRoot.statusCode).toBe(200);
        expect(headRoot.body).toBe('');
        expect(headRoot.headers['content-length']).toBe(
          String(TEXT_ENCODER.encode('<h1>Ashtide</h1>').byteLength),
        );

        const headMissing = await rawReq(server.port, 'HEAD', '/does-not-exist.js');
        expect(headMissing.statusCode).toBe(404);
        expect(headMissing.body).toBe('');

        const subIndex = await rawReq(server.port, 'GET', '/ashtide-playtest/');
        expect(subIndex.statusCode).toBe(200);
        expect(subIndex.body).toBe('<h1>Ashtide</h1>');
        // Finding #3a: 200 responses must NOT hardcode connection: close so keep-alive / multi-chunk benchmarks reuse sockets
        expect(subIndex.headers['connection']).not.toBe('close');

        const keepAliveAgent = new HttpAgent({ keepAlive: true, maxSockets: 1 });
        try {
          const kaReq = (path: string) =>
            new Promise<{ status: number; connHeader: string | undefined; reusedSocket: boolean }>(
              (resKa, rejKa) => {
                const r = httpRequest(
                  { host: '127.0.0.1', port: server.port, method: 'GET', path, agent: keepAliveAgent },
                  (resp) => {
                    resp.resume();
                    resp.once('end', () =>
                      resKa({
                        status: resp.statusCode ?? 0,
                        connHeader:
                          typeof resp.headers['connection'] === 'string'
                            ? resp.headers['connection']
                            : undefined,
                        reusedSocket: r.reusedSocket,
                      }),
                    );
                    resp.once('error', rejKa);
                  },
                );
                r.once('error', rejKa);
                r.end();
              },
            );
          const firstKa = await kaReq('/');
          const secondKa = await kaReq('/ashtide-playtest/');
          expect(firstKa.status).toBe(200);
          expect(secondKa.status).toBe(200);
          expect(firstKa.connHeader).not.toBe('close');
          expect(secondKa.reusedSocket).toBe(true);
        } finally {
          keepAliveAgent.destroy();
        }
      } finally {
        await server.close();
      }

      // Finding #3b: optional gzip compression compresses JS/HTML when Accept-Encoding allows gzip, honors gzip;q=0, and serves accurate HEAD content-length
      const largeJs = `export const payload = ${JSON.stringify('ashtide-compressible-'.repeat(400))};\n`;
      writeFileSync(join(pkgDir, 'assets', 'bundle.js'), largeJs, 'utf8');
      const gzipServer = await (
        startStaticReleaseServer as (
          dir: string,
          port: number,
          subpath: string,
          opts?: { readonly enableGzip?: boolean },
        ) => ReturnType<typeof startStaticReleaseServer>
      )(pkgDir, 0, '/ashtide-playtest/', { enableGzip: true });
      try {
        const rawBufReq = (method: string, path: string, acceptEncoding?: string) =>
          new Promise<{
            statusCode: number;
            headers: Readonly<Record<string, string | readonly string[] | undefined>>;
            buf: Uint8Array;
          }>((resBuf, rejBuf) => {
            const headers: Record<string, string> = {};
            if (acceptEncoding !== undefined) {
              headers['accept-encoding'] = acceptEncoding;
            }
            const req = httpRequest(
              { host: '127.0.0.1', port: gzipServer.port, method, path, headers },
              (res) => {
                const chunks: Uint8Array[] = [];
                res.on('data', (c: Uint8Array | string) =>
                  chunks.push(typeof c === 'string' ? TEXT_ENCODER.encode(c) : new Uint8Array(c)),
                );
                res.once('end', () => {
                  const totalLen = chunks.reduce((s, ch) => s + ch.byteLength, 0);
                  const merged = new Uint8Array(totalLen);
                  let offset = 0;
                  for (const ch of chunks) {
                    merged.set(ch, offset);
                    offset += ch.byteLength;
                  }
                  resBuf({
                    statusCode: res.statusCode ?? 0,
                    headers: res.headers,
                    buf: merged,
                  });
                });
                res.once('error', rejBuf);
              },
            );
            req.once('error', rejBuf);
            req.end();
          });

        const gzGet = await rawBufReq('GET', '/assets/bundle.js', 'gzip, deflate, br');
        expect(gzGet.statusCode).toBe(200);
        expect(gzGet.headers['content-encoding']).toBe('gzip');
        expect(String(gzGet.headers['vary'] ?? '').toLowerCase()).toContain('accept-encoding');
        expect(gzGet.buf.byteLength).toBeLessThan(TEXT_ENCODER.encode(largeJs).byteLength / 3);
        expect(new TextDecoder().decode(gunzipSync(gzGet.buf))).toBe(largeJs);

        const gzHead = await rawBufReq('HEAD', '/assets/bundle.js', 'gzip');
        expect(gzHead.statusCode).toBe(200);
        expect(gzHead.headers['content-encoding']).toBe('gzip');
        expect(gzHead.headers['content-length']).toBe(String(gzGet.buf.byteLength));
        expect(gzHead.buf.byteLength).toBe(0);

        const qZeroGet = await rawBufReq('GET', '/assets/bundle.js', 'gzip;q=0, identity');
        expect(qZeroGet.statusCode).toBe(200);
        expect(qZeroGet.headers['content-encoding']).toBeUndefined();
        expect(new TextDecoder().decode(qZeroGet.buf)).toBe(largeJs);
      } finally {
        await gzipServer.close();
      }

      // [R2-5] RFC 9110 §12.4.2 strict qvalue unit tests for clientAcceptsGzip
      expect(clientAcceptsGzip(undefined)).toBe(false);
      expect(clientAcceptsGzip('')).toBe(false);
      expect(clientAcceptsGzip('gzip;q=0, *')).toBe(false);
      expect(clientAcceptsGzip('*;q=1')).toBe(true);
      expect(clientAcceptsGzip('*;q=0')).toBe(false);
      expect(clientAcceptsGzip('x-gzip;q=0.5')).toBe(true);
      expect(clientAcceptsGzip('gzip;q=, *')).toBe(true);
      expect(clientAcceptsGzip('gzip; q = 0')).toBe(false);
      expect(clientAcceptsGzip('gzip;q=0x1')).toBe(false);
      expect(clientAcceptsGzip('gzip;q=0b1')).toBe(false);
      expect(clientAcceptsGzip('gzip;q=1e-2')).toBe(false);
      expect(clientAcceptsGzip('gzip;q=1.5')).toBe(false);
      expect(clientAcceptsGzip(['deflate', 'gzip;q=0.5'])).toBe(true);
      expect(BOOT_SHELL_DISMISSED_SNIPPET).toContain("pointerEvents === 'none'");
    });

    // Finding #6: verifyReleaseArtifact rejects empty/whitespace dirPath/zipPath, invalid port/browserTimeoutMs, and runVerifyCli resolves relative --chrome-path against projectRoot
    await withTempDirAsync('ashtide-rel-verify-validate-', async (rootDir) => {
      await expect(verifyReleaseArtifact({ dirPath: '', skipBrowser: true })).rejects.toThrow(
        /Invalid dirPath/i,
      );
      await expect(verifyReleaseArtifact({ dirPath: '   ', skipBrowser: true })).rejects.toThrow(
        /Invalid dirPath/i,
      );
      await expect(verifyReleaseArtifact({ zipPath: ' \t ', skipBrowser: true })).rejects.toThrow(
        /Invalid zipPath/i,
      );
      await expect(
        verifyReleaseArtifact({ dirPath: rootDir, port: -1, skipBrowser: true }),
      ).rejects.toThrow(/Invalid port/i);
      await expect(
        verifyReleaseArtifact({ dirPath: rootDir, port: 70_000, skipBrowser: true }),
      ).rejects.toThrow(/Invalid port/i);
      await expect(
        verifyReleaseArtifact({ dirPath: rootDir, browserTimeoutMs: 0, skipBrowser: true }),
      ).rejects.toThrow(/Invalid browserTimeoutMs/i);
      await expect(
        verifyReleaseArtifact({ dirPath: rootDir, browserTimeoutMs: Number.NaN, skipBrowser: true }),
      ).rejects.toThrow(/Invalid browserTimeoutMs/i);

      const pkgDir = join(rootDir, 'pkg');
      mkdirSync(join(pkgDir, 'assets'), { recursive: true });
      const html = '<!doctype html><html><head><meta name="ashtide-version" content="v0.1.0+abc1234"></head><body></body></html>';
      writeFileSync(join(pkgDir, 'index.html'), html, 'utf8');
      const captured: string[] = [];
      const origLog = console.log;
      console.log = (...a: unknown[]) => captured.push(a.map(String).join(' '));
      let code = 0;
      try {
        code = await runVerifyCli(
          ['--dir=pkg', '--chrome-path=./bin/missing-chrome', '--json'],
          rootDir,
        );
      } finally {
        console.log = origLog;
      }
      expect(code).toBe(1);
      const parsed = JSON.parse(captured.join('\n')) as { errors: string[] };
      const expectedChrome = resolve(rootDir, './bin/missing-chrome');
      expect(parsed.errors.some((e) => e.includes(expectedChrome))).toBe(true);
    });
  });

  // Finding #2: release browser smoke gate MUST fail if #boot-loader remains visible over a mounted #app canvas
  it('verifyReleaseArtifact fails browser smoke check when #boot-loader stays visible over mounted #app canvas', async () => {
    await withTempDirAsync('ashtide-rel-stuck-loader-', async (repoDir) => {
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );
      const identity = resolveBuildIdentity(repoDir, {
        env: { SOURCE_DATE_EPOCH: '1740000000' },
      });
      const distDir = join(repoDir, 'dist');
      mkdirSync(join(distDir, 'assets'), { recursive: true });

      const buildPayload = JSON.stringify({
        version: identity.versionTag,
        packageVersion: identity.packageVersion,
        commit: identity.git.commitSha,
        shortCommit: identity.git.shortSha,
        branch: identity.git.branch,
        dirty: identity.git.dirty,
        buildEpoch: identity.buildDateIso,
      });
      const jsBody = [
        'const app = document.getElementById("app");',
        'const c = document.createElement("canvas");',
        'c.width = 540; c.height = 960;',
        'app.appendChild(c);',
      ].join('\n');
      const htmlBody = [
        '<!doctype html><html><head>',
        `<meta name="ashtide-version" content="${identity.versionTag}">`,
        `<meta name="ashtide-commit" content="${identity.git.shortSha}">`,
        `<meta name="ashtide-build-epoch" content="${identity.buildDateIso}">`,
        `<script>Object.defineProperty(window,"__ASHTIDE_BUILD__",{value:Object.freeze(${buildPayload}),writable:false,configurable:false,enumerable:true});</script>`,
        '<script type="module" src="./assets/index-stuck.js"></script>',
        '</head><body>',
        '<div id="app"></div>',
        '<div id="boot-loader" style="position:fixed;inset:0;z-index:20;opacity:1;display:flex">STUCK</div>',
        '</body></html>',
      ].join('\n');
      writeFileSync(join(distDir, 'index.html'), htmlBody, 'utf8');
      writeFileSync(join(distDir, 'assets', 'index-stuck.js'), jsBody, 'utf8');

      const pkg = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'release'),
        identity,
      });

      const report = await verifyReleaseArtifact({
        dirPath: pkg.stageDir,
        port: 0,
        skipBrowser: false,
        browserTimeoutMs: 3_500,
      });
      expect(report.ok).toBe(false);
      expect(report.browserRoutes.map((r) => r.label)).toEqual([
        'root',
        'subpath',
        'mobile-subpath',
      ]);
      expect(report.browserRoutes[0]?.canvasReady).toBe(true);
      expect(report.browserRoutes[2]?.device).toBe('mobile');
      expect(report.errors.some((e) => e.includes('#boot-loader'))).toBe(true);
    });
  }, 45_000);

  // [Audit Findings #1-#4] Full runtime coverage of cli.ts Gate #5 (size-budget):
  //   1. Preloads --baseline BEFORE Gate #4 deletes stageDir (same-slug self-baseline stays intact and reports real delta)
  //   2. Fails fast on nonexistent/corrupt --baseline BEFORE running build/package gates
  //   3. Enforces budget violations with budgetReport populated, smokeReport null, exit code 1, and baseline chunk diffs rendered on both PASS & FAIL
  //   4. Honors --no-budget by skipping Gate #5 cleanly
  it('runReleasePipeline executes Gate #5 size-budget cleanly with same-slug baseline snapshot, fail-fast baseline validation, violation diff rendering, and --no-budget', async () => {
    await withTempDirAsync('ashtide-rel-gate5-', async (fixtureRoot) => {
      writeFileSync(
        join(fixtureRoot, 'package.json'),
        JSON.stringify({ name: 'ashtide-gate5-fixture', version: '0.1.0', type: 'module' }),
        'utf8',
      );
      const fakeViteDir = join(fixtureRoot, 'node_modules', 'vite', 'bin');
      mkdirSync(fakeViteDir, { recursive: true });
      writeFileSync(
        join(fixtureRoot, 'node_modules', 'vite', 'package.json'),
        JSON.stringify({ name: 'vite', version: '8.4.0' }),
        'utf8',
      );
      writeFileSync(
        join(fakeViteDir, 'vite.js'),
        [
          "import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
          "import { join, resolve } from 'node:path';",
          "const args = process.argv.slice(2);",
          "const outIdx = args.indexOf('--outDir');",
          "const outDir = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]) : resolve(process.cwd(), 'dist');",
          "const spec = JSON.parse(readFileSync(join(process.cwd(), 'fixture-build-spec.json'), 'utf8'));",
          "mkdirSync(join(outDir, 'assets'), { recursive: true });",
          "for (const [rel, body] of Object.entries(spec.assets)) {",
          "  writeFileSync(join(outDir, rel), String(body), 'utf8');",
          "}",
          "const html = [",
          "  '<!doctype html><html><head>',",
          "  '<meta name=\"ashtide-version\" content=\"' + spec.versionTag + '\" />',",
          "  '<meta name=\"ashtide-commit\" content=\"' + spec.shortSha + '\" />',",
          "  '<meta name=\"ashtide-build-epoch\" content=\"' + spec.buildDateIso + '\" />',",
          "  '<script type=\"module\" src=\"./' + spec.entryAsset + '\"></script>',",
          "  '</head><body><div id=\"app\"></div></body></html>',",
          "].join('');",
          "writeFileSync(join(outDir, 'index.html'), html, 'utf8');",
        ].join('\n'),
        'utf8',
      );

      const identity = resolveBuildIdentity(fixtureRoot, {
        releaseTagOverride: 'v0.1.0-test1',
      });
      const writeBuildSpec = (extraSimBytes: number, omitPhaser = false): void => {
        const assets: Record<string, string> = {
          'assets/index-Ab12Cd34.js': 'export const entry = "ok";\n',
          'assets/game-sim-Ef56Gh78.js': `export const sim = "${'S'.repeat(extraSimBytes)}";\n`,
          'assets/game-data-Qr12St34.js': 'export const data = "ok";\n',
          'assets/game-audio-Uv56Wx78.js': 'export const audio = "ok";\n',
          'assets/game-render-Ij90Kl12.js': 'export const render = "ok";\n',
          'assets/game-ui-Yz90Ab12.js': 'export const ui = "ok";\n',
        };
        if (!omitPhaser) {
          assets['assets/phaser-engine-Mn34Op56.js'] = 'export const phaser = "slim";\n';
        }
        writeFileSync(
          join(fixtureRoot, 'fixture-build-spec.json'),
          JSON.stringify({
            versionTag: identity.versionTag,
            shortSha: identity.git.shortSha,
            buildDateIso: identity.buildDateIso,
            entryAsset: 'assets/index-Ab12Cd34.js',
            assets,
          }),
          'utf8',
        );
      };

      // 1) Initial clean run produces baseline build-info.json inside release/<slug>/
      writeBuildSpec(20);
      const firstArgs = parseReleaseCliArgs([
        '--skip-checks',
        '--no-repro',
        '--tag=v0.1.0-test1',
      ]);
      const firstReport = await runReleasePipeline(fixtureRoot, firstArgs);
      expect(firstReport.ok).toBe(true);
      expect(firstReport.budgetReport?.ok).toBe(true);
      expect(firstReport.packageResult).not.toBeNull();
      const sameSlugBaselineRel = `release/${firstReport.packageResult!.identity.artifactSlug}/${BUILD_INFO_FILENAME}`;
      expect(existsSync(join(fixtureRoot, sameSlugBaselineRel))).toBe(true);

      // 2) Second run grows game-sim by +500 bytes AND passes --baseline pointing INSIDE the same stageDir!
      //    Preloading before Gate #4 MUST preserve the old baseline rather than clobbering it into a 0 B self-diff.
      writeBuildSpec(520);
      const secondArgs = parseReleaseCliArgs([
        '--skip-checks',
        '--no-repro',
        '--tag=v0.1.0-test1',
        `--baseline=${sameSlugBaselineRel}`,
      ]);
      const secondReport = await runReleasePipeline(fixtureRoot, secondArgs);
      expect(secondReport.ok).toBe(true);
      expect(secondReport.budgetReport?.ok).toBe(true);
      expect(secondReport.budgetReport?.baseline?.deltaTotalRawBytes).toBe(500);
      const simChunkDelta = secondReport.budgetReport?.baseline?.chunks.find(
        (c) => c.group === 'assets/game-sim-*.js',
      );
      expect(simChunkDelta?.deltaBytes).toBe(500);
      const passText = formatReleasePipelineReport(secondReport);
      expect(passText).toContain('[PASS] size-budget');
      expect(passText).toContain('baseline:');
      expect(passText).toContain('assets/game-sim-*.js');
      expect(passText).toContain('+500 B');

      // 3) Budget violation run (missing required phaser-engine chunk) with --baseline MUST fail Gate #5,
      //    keep packageResult & budgetReport, skip browser-smoke (null), AND still render baseline chunk diffs!
      writeBuildSpec(520, true);
      const failArgs = parseReleaseCliArgs([
        '--skip-checks',
        '--no-repro',
        '--tag=v0.1.0-test1',
        `--baseline=${sameSlugBaselineRel}`,
      ]);
      const failReport = await runReleasePipeline(fixtureRoot, failArgs);
      expect(failReport.ok).toBe(false);
      expect(failReport.packageResult).not.toBeNull();
      expect(failReport.budgetReport?.ok).toBe(false);
      expect(failReport.smokeReport).toBeNull();
      expect(failReport.errors.some((e) => e.startsWith('Budget:'))).toBe(true);
      const failText = formatReleasePipelineReport(failReport);
      expect(failText).toContain('[FAIL] size-budget');
      expect(failText).toContain('baseline:');
      expect(failText).toContain('assets/phaser-engine-*.js');

      // 4) Nonexistent --baseline MUST fail fast BEFORE running build/package gates!
      const badBaselineArgs = parseReleaseCliArgs([
        '--skip-checks',
        '--no-repro',
        '--tag=v0.1.0-test1',
        '--baseline=release/does-not-exist/build-info.json',
      ]);
      const badBaselineReport = await runReleasePipeline(fixtureRoot, badBaselineArgs);
      expect(badBaselineReport.ok).toBe(false);
      expect(badBaselineReport.reproReport).toBeNull();
      expect(badBaselineReport.packageResult).toBeNull();
      expect(badBaselineReport.gates.some((g) => g.name === 'size-budget' && !g.ok)).toBe(true);
      expect(badBaselineReport.errors.some((e) => /not found/i.test(e))).toBe(true);

      // 5) --no-budget skips Gate #5 cleanly even when required chunks are omitted
      const skipBudgetArgs = parseReleaseCliArgs([
        '--skip-checks',
        '--no-repro',
        '--tag=v0.1.0-test1',
        '--no-budget',
      ]);
      const skipBudgetReport = await runReleasePipeline(fixtureRoot, skipBudgetArgs);
      expect(skipBudgetReport.ok).toBe(true);
      expect(skipBudgetReport.budgetReport).toBeNull();
      expect(
        skipBudgetReport.gates.some((g) => g.name === 'size-budget' && g.skipped && g.ok),
      ).toBe(true);

      // 6) [3ca048a4 P3] Programmatic conflict (noBudget + baselinePath) rejects immediately,
      //    and whitespace-only programmatic baselinePath fails fast with Invalid baselinePath
      await expect(
        runReleasePipeline(fixtureRoot, {
          ...skipBudgetArgs,
          baselinePath: sameSlugBaselineRel,
        }),
      ).rejects.toThrow(/Cannot combine --no-budget with --baseline/);

      const blankBaselineReport = await runReleasePipeline(fixtureRoot, {
        ...firstArgs,
        baselinePath: '   ',
      });
      expect(blankBaselineReport.ok).toBe(false);
      expect(blankBaselineReport.reproReport).toBeNull();
      expect(blankBaselineReport.errors.some((e) => /Invalid baselinePath/i.test(e))).toBe(true);

      // 6b) [Audit R160-3b P2] Raw baselinePath hazards (control chars, reserved traversal, ADS traversal)
      //     MUST be rejected before path.resolve() collapses them
      for (const badRawBaseline of ['\nrelease/build-info.json\r', 'aux/../build-info.json', 'foo:ads/../build-info.json']) {
        const badRawReport = await runReleasePipeline(fixtureRoot, {
          ...firstArgs,
          baselinePath: badRawBaseline,
        });
        expect(badRawReport.ok).toBe(false);
        expect(badRawReport.reproReport).toBeNull();
        expect(badRawReport.errors.some((e) => /Invalid baselinePath/i.test(e))).toBe(true);
      }

      // 7) [Audit Finding #6 & P3 #1] runReleasePipeline --precompress emits .gz/.br sidecars,
      //    uses DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES when sidecars > 0, and verifies cleanly via verifyReleaseArtifact
      writeBuildSpec(800);
      const precompressArgs = parseReleaseCliArgs([
        '--skip-checks',
        '--no-repro',
        '--precompress',
        '--tag=v0.1.0-test1',
      ]);
      const precompressReport = await runReleasePipeline(fixtureRoot, precompressArgs);
      expect(precompressReport.ok).toBe(true);
      expect(precompressReport.packageResult?.precompressSummary.enabled).toBe(true);
      expect(precompressReport.packageResult?.precompressSummary.sidecars.length).toBeGreaterThan(0);
      expect(precompressReport.budgetReport?.limits.maxZipBytes).toBe(2_650 * 1024);
      const precompVerify = await verifyReleaseArtifact({
        zipPath: precompressReport.packageResult!.zipPath,
        skipBrowser: true,
      });
      expect(precompVerify.ok).toBe(true);

      // 8) [Audit e576ecf1 P3-2] assertWritableRegularFilePath rejects directory/junction at zipPath BEFORE wiping existing stageDir
      const guardRelDir = join(fixtureRoot, 'rel-zip-guard');
      const guardStageDir = join(guardRelDir, identity.artifactSlug);
      const guardSentinel = join(guardStageDir, 'keep-me.txt');
      mkdirSync(guardStageDir, { recursive: true });
      writeFileSync(guardSentinel, 'preserve', 'utf8');
      mkdirSync(join(guardRelDir, `${identity.artifactSlug}-playable.zip`), { recursive: true });
      expect(() =>
        assembleReleasePackage(fixtureRoot, {
          distDir: join(fixtureRoot, 'dist'),
          releaseDir: guardRelDir,
          identity,
        }),
      ).toThrow(/Refusing to overwrite symlink or non-regular file/);
      expect(existsSync(guardSentinel)).toBe(true);
    });
  }, 30_000);

  it('verify.ts supports --skip-mobile and fail-closed --max-mobile-webgl-programs=<N> across CLI, API, budget evaluator, and report formatter', async () => {
    expect(DEFAULT_VERIFY_MAX_MOBILE_WEBGL_PROGRAMS).toBe(1);

    const defaults = parseVerifyCliArgs([]);
    expect(defaults.skipMobile).toBe(false);
    expect(defaults.maxMobileWebglPrograms).toBeUndefined();

    expect(parseVerifyCliArgs(['--skip-mobile'])).toMatchObject({ skipMobile: true });
    expect(parseVerifyCliArgs(['--max-mobile-webgl-programs=0'])).toMatchObject({
      skipMobile: false,
      maxMobileWebglPrograms: 0,
    });
    expect(parseVerifyCliArgs(['--max-mobile-webgl-programs', '2'])).toMatchObject({
      skipMobile: false,
      maxMobileWebglPrograms: 2,
    });

    const invalidArgs: readonly (readonly string[])[] = [
      ['--max-mobile-webgl-programs'],
      ['--max-mobile-webgl-programs='],
      ['--max-mobile-webgl-programs', '--json'],
      ['--max-mobile-webgl-programs=-1'],
      ['--max-mobile-webgl-programs=1.5'],
      ['--max-mobile-webgl-programs=1e2'],
      ['--max-mobile-webgl-programs=+1'],
      ['--max-mobile-webgl-programs=9007199254740992'],
      ['--skip-mobile', '--max-mobile-webgl-programs=1'],
      ['--skip-browser', '--max-mobile-webgl-programs=1'],
    ];
    for (const argv of invalidArgs) {
      expect(() => parseVerifyCliArgs(argv)).toThrow();
    }

    expect(WEBGL_TELEMETRY_PRELOAD_SCRIPT).toBe(BENCH_WEBGL_TELEMETRY_PRELOAD_SCRIPT);

    // runVerifyCli --json fail-closed errors for contradictory mobile/browser flags
    for (const badArgv of [
      ['--skip-mobile', '--max-mobile-webgl-programs=1', '--json'],
      ['--skip-browser', '--max-mobile-webgl-programs=1', '--json'],
    ]) {
      const logs: string[] = [];
      const origLog = console.log;
      console.log = (...args: unknown[]) => {
        logs.push(args.map((a) => String(a)).join(' '));
      };
      try {
        const exitCode = await runVerifyCli(badArgv);
        expect(exitCode).toBe(1);
      } finally {
        console.log = origLog;
      }
      const parsed = JSON.parse(logs.join('\n')) as { ok: boolean; errors: string[] };
      expect(parsed.ok).toBe(false);
      expect(parsed.errors.some((e) => /Cannot combine/i.test(e))).toBe(true);
    }

    const usage = formatVerifyCliUsage();
    expect(usage).toContain('--skip-mobile');
    expect(usage).toContain('--max-mobile-webgl-programs=<N>');

    for (const badCap of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() =>
        evaluateVerifyWebglProgramBudget({
          label: 'mobile-subpath',
          maxWebglPrograms: badCap,
          webglPrograms: 5,
          webglShaders: 10,
        }),
      ).toThrow(/Invalid maxWebglPrograms/i);
    }

    expect(
      evaluateVerifyWebglProgramBudget({
        label: 'mobile-subpath',
        maxWebglPrograms: undefined,
        webglPrograms: undefined,
        webglShaders: undefined,
      }),
    ).toBeNull();
    expect(
      evaluateVerifyWebglProgramBudget({
        label: 'mobile-subpath',
        maxWebglPrograms: 0,
        webglPrograms: 0,
        webglShaders: 0,
        rendererKind: 'canvas',
      }),
    ).toBeNull();
    expect(
      evaluateVerifyWebglProgramBudget({
        label: 'mobile-subpath',
        maxWebglPrograms: 1,
        webglPrograms: 1,
        webglShaders: 2,
        rendererKind: 'webgl',
      }),
    ).toBeNull();
    // [Audit R143 #1] Fail-closed when maxWebglPrograms >= 1 and WebGL falls back to Canvas2D (0 programs)
    expect(
      evaluateVerifyWebglProgramBudget({
        label: 'mobile-subpath',
        maxWebglPrograms: 1,
        webglPrograms: 0,
        webglShaders: 0,
      }),
    ).toContain('expected >= 1 WebGL program');
    expect(
      evaluateVerifyWebglProgramBudget({
        label: 'mobile-subpath',
        maxWebglPrograms: 1,
        webglPrograms: 0,
        webglShaders: 0,
        rendererKind: 'canvas',
      }),
    ).toContain('expected WebGL renderer');

    // [Audit R143 #2] cli.ts forwards --skip-mobile & --max-mobile-webgl-programs=<N> (ASHTIDE_PHASER_MODE=full escape hatch)
    expect(parseReleaseCliArgs(['--no-budget', '--smoke', '--skip-mobile'])).toMatchObject({
      noBudget: true,
      smoke: true,
      skipMobile: true,
    });
    expect(
      parseReleaseCliArgs(['--no-budget', '--smoke', '--max-mobile-webgl-programs=16']),
    ).toMatchObject({
      noBudget: true,
      smoke: true,
      skipMobile: false,
      maxMobileWebglPrograms: 16,
    });
    expect(() =>
      parseReleaseCliArgs(['--smoke', '--skip-mobile', '--max-mobile-webgl-programs=1']),
    ).toThrow(/Cannot combine --skip-mobile with --max-mobile-webgl-programs/i);
    // [Audit R145 #1] Fail-closed when --max-mobile-webgl-programs or --skip-mobile is passed without --smoke
    expect(() => parseReleaseCliArgs(['--max-mobile-webgl-programs=0'])).toThrow(
      /Cannot use --max-mobile-webgl-programs without --smoke/i,
    );
    expect(() => parseReleaseCliArgs(['--skip-mobile'])).toThrow(
      /Cannot use --skip-mobile without --smoke/i,
    );
    expect(() => parseReleaseCliArgs(['--smoke', '--max-mobile-webgl-programs=-1'])).toThrow(
      /Invalid --max-mobile-webgl-programs/i,
    );
    expect(() =>
      parseReleaseCliArgs(['--smoke', '--max-mobile-webgl-programs=9007199254740992']),
    ).toThrow(/Invalid --max-mobile-webgl-programs/i);
    const relUsage = formatReleasePipelineUsage();
    expect(relUsage).toContain('--skip-mobile');
    expect(relUsage).toContain('--max-mobile-webgl-programs=<N>');
    await expect(
      runReleasePipeline(process.cwd(), {
        ...parseReleaseCliArgs(['--skip-checks', '--no-repro']),
        skipMobile: true,
        maxMobileWebglPrograms: 1,
      }),
    ).rejects.toThrow(/Cannot combine --skip-mobile with --max-mobile-webgl-programs/i);
    await expect(
      runReleasePipeline(process.cwd(), {
        ...parseReleaseCliArgs(['--skip-checks', '--no-repro']),
        maxMobileWebglPrograms: -1,
      }),
    ).rejects.toThrow(/Invalid maxMobileWebglPrograms/i);
    await expect(
      runReleasePipeline(process.cwd(), {
        ...parseReleaseCliArgs(['--skip-checks', '--no-repro']),
        maxMobileWebglPrograms: 0,
      }),
    ).rejects.toThrow(/Cannot use --max-mobile-webgl-programs without --smoke/i);
    await expect(
      runReleasePipeline(process.cwd(), {
        ...parseReleaseCliArgs(['--skip-checks', '--no-repro']),
        skipMobile: true,
      }),
    ).rejects.toThrow(/Cannot use --skip-mobile without --smoke/i);

    // [Audit R145 #4] resolveStaticRequestFile rejects Windows NTFS ADS colons (:) and control chars with 403
    await withTempDirAsync('ashtide-rel-ads-guard-', async (dir) => {
      writeFileSync(join(dir, 'index.html'), '<!doctype html>', 'utf8');
      expect(resolveStaticRequestFile(dir, '/index.html::$DATA', '/ashtide-playtest/')).toEqual({
        status: 403,
      });
      expect(resolveStaticRequestFile(dir, '/index.html:Zone.Identifier', '/ashtide-playtest/')).toEqual({
        status: 403,
      });
      expect(
        resolveStaticRequestFile(dir, '/ashtide-playtest/index.html%3A%3A$DATA', '/ashtide-playtest/'),
      ).toEqual({
        status: 403,
      });
      expect(resolveStaticRequestFile(dir, '/index.html%0a', '/ashtide-playtest/')).toEqual({
        status: 403,
      });
    });

    // [Audit R145 #5] ZIP .sha256 sidecar lstat treats ONLY ENOENT as absent and fails closed on EACCES/ELOOP/etc.,
    // and runVerifyCli --json catches discovery errors cleanly as structured JSON with exit code 1
    expect(
      statOptionalZipSidecar('fake.zip.sha256', () => {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      }),
    ).toEqual({ kind: 'missing' });
    expect(
      statOptionalZipSidecar('fake.zip.sha256', () => {
        throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      }),
    ).toEqual({
      kind: 'error',
      message: 'Failed to stat ZIP sidecar checksum fake.zip.sha256: permission denied',
    });
    expect(
      statOptionalZipSidecar('fake.zip.sha256', () => {
        throw Object.assign(new Error('symlink loop'), { code: 'ELOOP' });
      }),
    ).toEqual({
      kind: 'error',
      message: 'Failed to stat ZIP sidecar checksum fake.zip.sha256: symlink loop',
    });
    {
      const logs: string[] = [];
      const origLog = console.log;
      console.log = (...args: unknown[]) => {
        logs.push(args.map((a) => String(a)).join(' '));
      };
      try {
        const code = await runVerifyCli(['--json'], 'bad\0root');
        expect(code).toBe(1);
      } finally {
        console.log = origLog;
      }
      const parsed = JSON.parse(logs.join('\n')) as { ok: boolean; errors: string[] };
      expect(parsed.ok).toBe(false);
      expect(parsed.errors.length).toBeGreaterThan(0);
    }
    expect(
      evaluateVerifyWebglProgramBudget({
        label: 'mobile-subpath',
        maxWebglPrograms: 1,
        webglPrograms: 2,
        webglShaders: 4,
      }),
    ).toContain('mobile-subpath: WebGL program count 2 exceeded maxMobileWebglPrograms=1 (shaders=4)');
    expect(
      evaluateVerifyWebglProgramBudget({
        label: 'mobile-subpath',
        maxWebglPrograms: 1,
        webglPrograms: undefined,
        webglShaders: undefined,
      }),
    ).toContain('mobile-subpath: WebGL telemetry unavailable; cannot enforce maxMobileWebglPrograms=1');

    await expect(
      verifyReleaseArtifact({ dirPath: 'dist', skipBrowser: true, maxMobileWebglPrograms: -1 }),
    ).rejects.toThrow(/Invalid maxMobileWebglPrograms/i);
    await expect(
      verifyReleaseArtifact({ dirPath: 'dist', skipBrowser: true, maxMobileWebglPrograms: 1.5 }),
    ).rejects.toThrow(/Invalid maxMobileWebglPrograms/i);
    await expect(
      verifyReleaseArtifact({ dirPath: 'dist', skipBrowser: true, maxMobileWebglPrograms: Number.NaN }),
    ).rejects.toThrow(/Invalid maxMobileWebglPrograms/i);
    await expect(
      verifyReleaseArtifact({
        dirPath: 'dist',
        skipBrowser: true,
        maxMobileWebglPrograms: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).rejects.toThrow(/Invalid maxMobileWebglPrograms/i);
    await expect(
      verifyReleaseArtifact({
        dirPath: 'dist',
        skipBrowser: true,
        skipMobile: true,
        maxMobileWebglPrograms: 1,
      }),
    ).rejects.toThrow(/Cannot combine skipMobile with maxMobileWebglPrograms/i);
    await expect(
      verifyReleaseArtifact({
        dirPath: 'dist',
        skipBrowser: true,
        maxMobileWebglPrograms: 1,
      }),
    ).rejects.toThrow(/Cannot combine skipBrowser with maxMobileWebglPrograms/i);
    // Range validation runs before conflict checks (and -0 normalizes cleanly without failing range)
    await expect(
      verifyReleaseArtifact({
        dirPath: 'dist',
        skipBrowser: true,
        maxMobileWebglPrograms: -0,
      }),
    ).rejects.toThrow(/Cannot combine skipBrowser with maxMobileWebglPrograms/i);

    const mockReport: ReleaseVerificationReport = {
      ok: true,
      sourceKind: 'zip',
      sourcePath: 'release/sample-playable.zip',
      zipSha256Verified: true,
      checksumsOk: true,
      verifiedFileCount: 10,
      htmlAuditErrors: [],
      buildInfo: null,
      browserSkipped: false,
      browserRoutes: [
        {
          label: 'mobile-subpath',
          device: 'mobile',
          url: 'http://127.0.0.1:16819/ashtide-playtest/?seed=20261207',
          expectedAssetPrefix: 'http://127.0.0.1:16819/ashtide-playtest/assets/',
          ok: true,
          canvasReady: true,
          bootShellDismissed: true,
          canvasWidth: 1170,
          canvasHeight: 2080,
          webglShaders: 2,
          webglPrograms: 1,
          jsLoadedFromExpectedPrefix: true,
          loadedUrlCount: 8,
          metaTags: {},
          runtimeBuild: null,
          runtimeBuildFrozen: true,
          consoleErrors: [],
          pageErrors: [],
          failedRequests: [],
          errors: [],
        },
      ],
      errors: [],
    };
    const formatted = formatVerifyReport(mockReport);
    expect(formatted).toContain('browser[mobile-subpath]: PASS');
    expect(formatted).toContain('canvas=1170x2080');
    expect(formatted).toContain('gl=2/1');
  });

  it('verifyReleaseArtifact live-Chrome integration exercises mobile-subpath emulation, deferred WebGL budget breach, skipMobile, mobile subpath leak, and post-settle failure', async () => {
    await withTempDirAsync('ashtide-rel-mobile-live-', async (repoDir) => {
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );
      const identity = resolveBuildIdentity(repoDir, {
        env: { SOURCE_DATE_EPOCH: '1740000000' },
      });
      const buildPayload = JSON.stringify({
        version: identity.versionTag,
        packageVersion: identity.packageVersion,
        commit: identity.git.commitSha,
        shortCommit: identity.git.shortSha,
        branch: identity.git.branch,
        dirty: identity.git.dirty,
        buildEpoch: identity.buildDateIso,
      });

      const makePackage = (tag: string, scriptBody: string) => {
        const distDir = join(repoDir, `dist-${tag}`);
        mkdirSync(join(distDir, 'assets'), { recursive: true });
        const htmlBody = [
          '<!doctype html><html><head>',
          '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
          '<link rel="icon" href="data:,">',
          `<meta name="ashtide-version" content="${identity.versionTag}">`,
          `<meta name="ashtide-commit" content="${identity.git.shortSha}">`,
          `<meta name="ashtide-build-epoch" content="${identity.buildDateIso}">`,
          `<script>Object.defineProperty(window,"__ASHTIDE_BUILD__",{value:Object.freeze(${buildPayload}),writable:false,configurable:false,enumerable:true});</script>`,
          '<script type="module" src="./assets/index-mob.js"></script>',
          '</head><body>',
          '<div id="app"></div>',
          '<div id="boot-loader" style="display:none"></div>',
          '</body></html>',
        ].join('\n');
        writeFileSync(join(distDir, 'index.html'), htmlBody, 'utf8');
        writeFileSync(join(distDir, 'assets', 'index-mob.js'), scriptBody, 'utf8');
        return assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: join(repoDir, `release-${tag}`),
          identity,
        });
      };

      // 1) Fixture that verifies Android Pixel 7 UA, 390x844@3x, touch, AND Web Worker launch UA on mobile,
      //    allocates 1 WebGL program at boot and a 2nd program 120ms later (inside the 400ms settle window).
      const deferredGlPkg = makePackage(
        'deferred-gl',
        [
          'const app = document.getElementById("app");',
          'const c = document.createElement("canvas");',
          'const isMobile = /Android 14; Pixel 7/.test(navigator.userAgent);',
          'if (isMobile) {',
          '  if (window.innerWidth !== 390 || window.innerHeight !== 844) throw new Error("bad mobile viewport " + window.innerWidth + "x" + window.innerHeight);',
          '  if (window.devicePixelRatio !== 3) throw new Error("bad mobile dpr " + window.devicePixelRatio);',
          '  if (navigator.maxTouchPoints < 5) throw new Error("bad touch points " + navigator.maxTouchPoints);',
          '  const workerCode = "self.postMessage(self.navigator.userAgent);";',
          '  const w = new Worker(URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" })));',
          '  w.onmessage = (ev) => {',
          '    if (!/Android 14; Pixel 7/.test(String(ev.data))) {',
          '      console.error("worker UA mismatch: " + String(ev.data));',
          '    }',
          '    w.terminate();',
          '  };',
          '}',
          'c.width = isMobile ? 1170 : 540;',
          'c.height = isMobile ? 2080 : 960;',
          'app.appendChild(c);',
          'const gl = c.getContext("webgl") || c.getContext("webgl2");',
          'if (gl) {',
          '  gl.createShader(gl.VERTEX_SHADER);',
          '  gl.createShader(gl.FRAGMENT_SHADER);',
          '  gl.createProgram();',
          '  if (isMobile) {',
          '    setTimeout(() => {',
          '      gl.createShader(gl.VERTEX_SHADER);',
          '      gl.createShader(gl.FRAGMENT_SHADER);',
          '      gl.createProgram();',
          '    }, 120);',
          '  }',
          '}',
        ].join('\n'),
      );

      // Default maxMobileWebglPrograms=1 MUST catch the deferred 2nd program during post-settle re-read!
      const breachReport = await verifyReleaseArtifact({
        dirPath: deferredGlPkg.stageDir,
        port: 0,
        skipBrowser: false,
        browserTimeoutMs: 25_000,
      });
      expect(breachReport.ok).toBe(false);
      expect(breachReport.browserRoutes.map((r) => r.label)).toEqual([
        'root',
        'subpath',
        'mobile-subpath',
      ]);
      const mobileBreachRoute = breachReport.browserRoutes[2]!;
      expect(mobileBreachRoute.device).toBe('mobile');
      expect(mobileBreachRoute.canvasWidth).toBe(1170);
      expect(mobileBreachRoute.canvasHeight).toBe(2080);
      expect(mobileBreachRoute.webglPrograms).toBe(2);
      expect(mobileBreachRoute.webglShaders).toBe(4);
      expect(mobileBreachRoute.consoleErrors).toEqual([]);
      expect(
        breachReport.errors.some((e) =>
          e.includes('mobile-subpath: WebGL program count 2 exceeded maxMobileWebglPrograms=1 (shaders=4)'),
        ),
      ).toBe(true);

      // Passing maxMobileWebglPrograms: 2 MUST pass all 3 routes cleanly!
      const passReport = await verifyReleaseArtifact({
        dirPath: deferredGlPkg.stageDir,
        port: 0,
        skipBrowser: false,
        maxMobileWebglPrograms: 2,
        browserTimeoutMs: 25_000,
      });
      expect(passReport.errors).toEqual([]);
      expect(passReport.ok).toBe(true);
      expect(passReport.browserRoutes.map((r) => r.label)).toEqual([
        'root',
        'subpath',
        'mobile-subpath',
      ]);

      // Passing skipMobile: true MUST omit mobile-subpath cleanly!
      const skipMobReport = await verifyReleaseArtifact({
        dirPath: deferredGlPkg.stageDir,
        port: 0,
        skipBrowser: false,
        skipMobile: true,
        browserTimeoutMs: 25_000,
      });
      expect(skipMobReport.ok).toBe(true);
      expect(skipMobReport.browserRoutes.map((r) => r.label)).toEqual(['root', 'subpath']);

      // 2) Fixture that triggers a same-origin root leak ONLY on mobile-subpath
      const mobileLeakPkg = makePackage(
        'mobile-leak',
        [
          'const app = document.getElementById("app");',
          'const c = document.createElement("canvas");',
          'c.width = 390; c.height = 844; app.appendChild(c);',
          'if (/Android 14; Pixel 7/.test(navigator.userAgent)) {',
          '  fetch("/root-leak-mobile.txt").catch(() => {});',
          '}',
        ].join('\n'),
      );
      const leakReport = await verifyReleaseArtifact({
        dirPath: mobileLeakPkg.stageDir,
        port: 0,
        skipBrowser: false,
        browserTimeoutMs: 25_000,
      });
      expect(leakReport.ok).toBe(false);
      expect(
        leakReport.errors.some((e) =>
          e.includes('mobile-subpath: leaked same-origin request outside subpath'),
        ),
      ).toBe(true);

      // 3) Fixture that boots healthy WebGL (2 shaders / 1 program) and then navigates away mid-settle
      //    (destroying execution context / closing telemetry), proving post-settle failure fails closed
      //    instead of passing on stale pre-settle counts!
      const postSettleNavPkg = makePackage(
        'post-settle-nav',
        [
          'const app = document.getElementById("app");',
          'const c = document.createElement("canvas");',
          'c.width = 390; c.height = 844; app.appendChild(c);',
          'const gl = c.getContext("webgl") || c.getContext("webgl2");',
          'if (gl) { gl.createShader(gl.VERTEX_SHADER); gl.createShader(gl.FRAGMENT_SHADER); gl.createProgram(); }',
          'if (/Android 14; Pixel 7/.test(navigator.userAgent)) {',
          '  setTimeout(() => { window.location.replace("about:blank"); }, 120);',
          '}',
        ].join('\n'),
      );
      const navFailReport = await verifyReleaseArtifact({
        dirPath: postSettleNavPkg.stageDir,
        port: 0,
        skipBrowser: false,
        browserTimeoutMs: 25_000,
      });
      expect(navFailReport.ok).toBe(false);
      expect(
        navFailReport.errors.some((e) =>
          /mobile-subpath: (#app canvas did not mount|WebGL telemetry unavailable|post-settle)/i.test(e),
        ),
      ).toBe(true);

      // 4) [Audit R143 #1] Canvas2D fallback fixture (gl=0/0, rendererKind="canvas") MUST FAIL CLOSED under default maxMobileWebglPrograms=1!
      const canvas2dPkg = makePackage(
        'canvas2d-fallback',
        [
          'const app = document.getElementById("app");',
          'const c = document.createElement("canvas");',
          'c.width = 390; c.height = 844; app.appendChild(c);',
          'const ctx2d = c.getContext("2d");',
          'if (ctx2d) { ctx2d.fillStyle = "#222"; ctx2d.fillRect(0, 0, 10, 10); }',
        ].join('\n'),
      );
      const c2dFailReport = await verifyReleaseArtifact({
        dirPath: canvas2dPkg.stageDir,
        port: 0,
        skipBrowser: false,
        browserTimeoutMs: 25_000,
      });
      expect(c2dFailReport.ok).toBe(false);
      expect(c2dFailReport.browserRoutes[2]?.rendererKind).toBe('canvas');
      expect(
        c2dFailReport.errors.some((e) =>
          /mobile-subpath: expected WebGL renderer to enforce maxMobileWebglPrograms=1/i.test(e),
        ),
      ).toBe(true);
    });
  }, 90_000);

  it('[Audit R151 #2/#3/#4/#6/#7] hardens ZIP dir case-collisions, extractZipSafe destDir, hostOs reparse/DOS-dir, checksum manifest/dir verification, and pre-wipe package validation', () => {
    // Helper to synthesize a minimal valid ZIP with custom raw entry names & CD attributes (supports explicit dirs)
    const buildRawZip = (
      specs: readonly { name: string; data?: Uint8Array; versionMadeBy?: number; externalAttrs?: number }[],
    ): Uint8Array => {
      const enc = new TextEncoder();
      const lfhChunks: Uint8Array[] = [];
      const cdChunks: Uint8Array[] = [];
      let localOffset = 0;
      for (const spec of specs) {
        const nameBytes = enc.encode(spec.name);
        const payload = spec.data ?? new Uint8Array(0);
        const entryCrc = crc32(payload);
        const lfh = new Uint8Array(30 + nameBytes.byteLength + payload.byteLength);
        const lv = new DataView(lfh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, 0, true);
        lv.setUint32(14, entryCrc, true);
        lv.setUint32(18, payload.byteLength, true);
        lv.setUint32(22, payload.byteLength, true);
        lv.setUint16(26, nameBytes.byteLength, true);
        lfh.set(nameBytes, 30);
        lfh.set(payload, 30 + nameBytes.byteLength);
        lfhChunks.push(lfh);

        const cd = new Uint8Array(46 + nameBytes.byteLength);
        const cv = new DataView(cd.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, spec.versionMadeBy ?? ((3 << 8) | 20), true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint32(16, entryCrc, true);
        cv.setUint32(20, payload.byteLength, true);
        cv.setUint32(24, payload.byteLength, true);
        cv.setUint16(28, nameBytes.byteLength, true);
        cv.setUint32(38, spec.externalAttrs ?? 0, true);
        cv.setUint32(42, localOffset, true);
        cd.set(nameBytes, 46);
        cdChunks.push(cd);

        localOffset += lfh.byteLength;
      }
      const cdSize = cdChunks.reduce((s, c) => s + c.byteLength, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, specs.length, true);
      ev.setUint16(10, specs.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, localOffset, true);

      const out = new Uint8Array(localOffset + cdSize + 22);
      let pos = 0;
      for (const c of [...lfhChunks, ...cdChunks, eocd]) {
        out.set(c, pos);
        pos += c.byteLength;
      }
      return out;
    };

    // R151 #2: Case-colliding directory segments and duplicate/case-colliding explicit dirs rejected in create & read
    expect(() =>
      createDeterministicZip([
        { path: 'assets/a.js', data: TEXT_ENCODER.encode('1') },
        { path: 'ASSETS/b.js', data: TEXT_ENCODER.encode('2') },
      ]),
    ).toThrow(/Case-colliding ZIP directory path/);

    const caseDirFilesZip = buildRawZip([
      { name: 'assets/a.js', data: TEXT_ENCODER.encode('1') },
      { name: 'ASSETS/b.js', data: TEXT_ENCODER.encode('2') },
    ]);
    expect(() => readZipEntries(caseDirFilesZip)).toThrow(/Case-colliding ZIP directory path/);

    const caseExplicitDirsZip = buildRawZip([
      { name: 'assets/', externalAttrs: (0o040755 << 16) >>> 0 },
      { name: 'ASSETS/', externalAttrs: (0o040755 << 16) >>> 0 },
    ]);
    expect(() => readZipEntries(caseExplicitDirsZip)).toThrow(/Case-colliding ZIP directory path|Duplicate/);

    const dupExplicitDirsZip = buildRawZip([
      { name: 'assets/', externalAttrs: (0o040755 << 16) >>> 0 },
      { name: 'assets/', externalAttrs: (0o040755 << 16) >>> 0 },
    ]);
    expect(() => readZipEntries(dupExplicitDirsZip)).toThrow(/Duplicate.*ZIP directory entry/);

    // Legitimate explicit dir followed by same-cased file still passes cleanly
    const validDirAndFileZip = buildRawZip([
      { name: 'assets/', externalAttrs: (0o040755 << 16) >>> 0 },
      { name: 'assets/a.js', data: TEXT_ENCODER.encode('ok') },
    ]);
    expect(readZipEntries(validDirAndFileZip)).toHaveLength(1);

    // R151 #4: Windows reparse-point (0x0400) rejected regardless of hostOs (VFAT=14, UNIX=3); VFAT DOS dir (0x10) rejected without trailing '/'
    const vfatReparseZip = buildRawZip([
      { name: 'hello.txt', data: TEXT_ENCODER.encode('x'), versionMadeBy: (14 << 8) | 20, externalAttrs: 0x0400 },
    ]);
    expect(() => readZipEntries(vfatReparseZip)).toThrow(/Forbidden Windows reparse-point/);

    const unixReparseZip = buildRawZip([
      {
        name: 'hello.txt',
        data: TEXT_ENCODER.encode('x'),
        versionMadeBy: (3 << 8) | 20,
        externalAttrs: ((0o100644 << 16) >>> 0) | 0x0400,
      },
    ]);
    expect(() => readZipEntries(unixReparseZip)).toThrow(/Forbidden Windows reparse-point/);

    const vfatDosDirNoSlashZip = buildRawZip([
      { name: 'hello.txt', data: TEXT_ENCODER.encode('x'), versionMadeBy: (14 << 8) | 20, externalAttrs: 0x10 },
    ]);
    expect(() => readZipEntries(vfatDosDirNoSlashZip)).toThrow(/directory-mode entry.*missing trailing "\/"/);

    // R151 #3: extractZipSafe rejects empty/whitespace/control-char/ADS/device/drive-relative destDir without touching CWD
    const sentinelZipName = 'ashtide-r151-never-write-to-cwd.txt';
    const smallValidZip = createDeterministicZip([
      { path: sentinelZipName, data: TEXT_ENCODER.encode('must-not-land-in-cwd') },
    ]);
    withTempDir('ashtide-r151-ext-', (dir) => {
      for (const badDest of [
        '',
        '   ',
        '\nout',
        'out\x00',
        join(dir, 'out:ads'),
        join(dir, 'CON'),
        'C:out',
        '\\\\?\\C:\\out',
      ]) {
        expect(() => extractZipSafe(smallValidZip, badDest)).toThrow(/Invalid ZIP extract destination/);
      }
      expect(existsSync(resolve(process.cwd(), sentinelZipName))).toBe(false);
    });

    // R151 #6: formatChecksumsFile, parseChecksumsFile, and verifyDirectoryChecksums hardening
    const validHashA = 'a'.repeat(64);
    const validHashB = 'b'.repeat(64);
    expect(() =>
      formatChecksumsFile([{ relativePath: `index.html\n${validHashB}  evil.js`, sha256: validHashA }]),
    ).toThrow();
    expect(() => formatChecksumsFile([{ relativePath: 'index.html', sha256: 'not-a-hash' }])).toThrow(
      /Invalid SHA-256/,
    );
    expect(() =>
      formatChecksumsFile([
        { relativePath: 'assets/app.js', sha256: validHashA },
        { relativePath: 'assets/APP.js', sha256: validHashB },
      ]),
    ).toThrow(/Duplicate or case-colliding/);

    expect(() => parseChecksumsFile(`${validHashA}  index.html:$DATA\n`)).toThrow(/Unsafe path/);
    expect(() => parseChecksumsFile(`${validHashA}  assets/CON.txt\n`)).toThrow(/Unsafe path/);
    expect(() => parseChecksumsFile(`${validHashA}  assets/trailing \n`)).toThrow(/Unsafe path/);
    expect(() => parseChecksumsFile(`${validHashA}  assets/trailing.\n`)).toThrow(/Unsafe path/);
    expect(() =>
      parseChecksumsFile(`${validHashA}  assets/app.js\n${validHashB}  assets/APP.js\n`),
    ).toThrow(/Duplicate or case-colliding/);
    expect(() =>
      parseChecksumsFile(`${validHashA}  assets/a.js\n${validHashB}  ASSETS/b.js\n`),
    ).toThrow(/Case-colliding/);

    withTempDir('ashtide-r151-pkg-', (dir) => {
      const pkgDir = join(dir, 'pkg');
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, 'index.html'), 'hi', 'utf8');
      writeFileSync(
        join(pkgDir, CHECKSUMS_FILENAME),
        formatChecksumsFile([
          { relativePath: 'index.html', sha256: createHash('sha256').update('hi').digest('hex') },
        ]),
        'utf8',
      );
      expect(verifyDirectoryChecksums(pkgDir).ok).toBe(true);

      // Empty/whitespace/control-char/ADS packageDir and ADS checksumsFileName fail cleanly
      expect(verifyDirectoryChecksums('').ok).toBe(false);
      expect(verifyDirectoryChecksums('   ').ok).toBe(false);
      expect(verifyDirectoryChecksums('\npkg').ok).toBe(false);
      expect(verifyDirectoryChecksums(`${pkgDir}:ads`).ok).toBe(false);
      expect(verifyDirectoryChecksums(pkgDir, 'CHECKSUMS.sha256::$DATA').ok).toBe(false);
      expect(verifyDirectoryChecksums(pkgDir, 'CON').ok).toBe(false);

      // Symlink/junction packageDir is rejected via lstatSync
      const linkPkgDir = join(dir, 'link-pkg');
      symlinkSync(pkgDir, linkPkgDir, process.platform === 'win32' ? 'junction' : 'dir');
      const linkCheck = verifyDirectoryChecksums(linkPkgDir);
      expect(linkCheck.ok).toBe(false);
      expect(linkCheck.errors.some((e) => /symlink/i.test(e))).toBe(true);

      // R151 #7: assembleReleasePackage validates compressionLevel & buildEpochSec BEFORE wiping existing stageDir
      const repoDir = join(dir, 'repo');
      const distDir = join(repoDir, 'dist');
      const relDir = join(repoDir, 'release');
      mkdirSync(join(distDir, 'assets'), { recursive: true });
      writeFileSync(join(repoDir, 'package.json'), JSON.stringify({ name: 'ashtide', version: '0.1.0' }), 'utf8');
      const identity = resolveBuildIdentity(repoDir, {
        env: { SOURCE_DATE_EPOCH: '1700000000', ASHTIDE_RELEASE_TAG: 'v0.1.0-r151' },
      });
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html><html><head>',
          `<meta name="ashtide-version" content="${identity.versionTag}">`,
          `<meta name="ashtide-commit" content="${identity.git.shortSha}">`,
          `<meta name="ashtide-build-epoch" content="${identity.buildDateIso}">`,
          '</head><body><script type="module" src="./assets/index-Ab12Cd34.js"></script></body></html>',
        ].join(''),
        'utf8',
      );
      writeFileSync(join(distDir, 'assets', 'index-Ab12Cd34.js'), 'export const x = 1;\n', 'utf8');
      const stageDir = join(relDir, identity.artifactSlug);
      const sentinel = join(stageDir, 'keep-me.txt');
      mkdirSync(stageDir, { recursive: true });
      writeFileSync(sentinel, 'preserve', 'utf8');

      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: relDir,
          identity,
          compressionLevel: 99,
        }),
      ).toThrow(/Invalid ZIP compressionLevel/);
      expect(existsSync(sentinel)).toBe(true);

      expect(() =>
        assembleReleasePackage(repoDir, {
          distDir,
          releaseDir: relDir,
          identity: { ...identity, buildEpochSec: Number.NaN },
        }),
      ).toThrow(/Invalid ZIP mtime epoch seconds/);
      expect(existsSync(sentinel)).toBe(true);
    });
  });

  it('[R162 B-6b] parseReleaseCliArgs and parseVerifyCliArgs reject ASCII control chars before .trim()', () => {
    for (const badReleaseArgv of [
      ['--dist-dir=\ndist\r'],
      ['--out-dir', '\trelease\n'],
      ['--baseline=\nprev/build-info.json\r'],
      ['--tag', '\tv0.1.0\n'],
      ['--from=\nHEAD~1\r'],
      ['--to', '\tHEAD\n'],
      ['--max-commits=\n10\r'],
      ['--port', '16819\n'],
      ['--subpath=\t/play/\n'],
      ['--chrome-path', '/usr/bin/chrome\x00'],
      ['--smoke', '--max-mobile-webgl-programs=\n1\r'],
      ['--dist-dir=dist\x7f'],
    ]) {
      expect(
        () => parseReleaseCliArgs(badReleaseArgv),
        `expected parseReleaseCliArgs control-char reject for ${JSON.stringify(badReleaseArgv)}`,
      ).toThrow(/control character/i);
    }
    expect(parseReleaseCliArgs(['--dist-dir= dist ', '--out-dir', ' release '])).toMatchObject({
      distDir: 'dist',
      releaseDir: 'release',
    });

    for (const badVerifyArgv of [
      ['--dir=\ndist\r'],
      ['--zip', '\tpkg.zip\n'],
      ['--port=\n16819\r'],
      ['--subpath', '\t/play/\n'],
      ['--chrome-path=/usr/bin/chrome\x00'],
      ['--max-mobile-webgl-programs=\n1\r'],
      ['--dir=dist\x7f'],
    ]) {
      expect(
        () => parseVerifyCliArgs(badVerifyArgv),
        `expected parseVerifyCliArgs control-char reject for ${JSON.stringify(badVerifyArgv)}`,
      ).toThrow(/control character/i);
    }
    expect(parseVerifyCliArgs(['--dir= dist ', '--subpath', ' /play/ '])).toMatchObject({
      dirPath: 'dist',
      subpath: '/play/',
    });
  });

  it('[R162 B-6a] supports baseDir in verifyDirectoryChecksumsWithInventory and verifyReleaseArtifact (including POSIX colon roots & tmpdir)', async () => {
    // B-6a (POSIX colon/reserved baseDir & tmpdir stripping under mocked linux platform)
    const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    try {
      const colonRoot = resolve('/builds/org:ashtide/aux/workspace');
      const colonTmpDir = resolve('/tmp/job:123/aux');
      const directColonRoot = resolve('/builds/org:ashtide');

      // 1. Passing colonRoot as baseDir strips ambient POSIX colons/reserved ancestors cleanly
      const underColonRoot = verifyDirectoryChecksumsWithInventory(
        resolve(colonRoot, 'pkg'),
        CHECKSUMS_FILENAME,
        {},
        colonRoot,
      );
      expect(underColonRoot.result.ok).toBe(false);
      expect(underColonRoot.result.errors[0]).toContain(
        'Package directory does not exist or is not a directory',
      );
      expect(underColonRoot.result.errors[0]).not.toMatch(/raw-colon|resolved-colon|raw-reserved|resolved-reserved/i);

      // 2. Passing colonTmpDir as baseDir strips ambient POSIX TMPDIR colons/reserved names for ZIP-extracted dirs
      const underColonTmp = verifyDirectoryChecksums(
        resolve(colonTmpDir, 'ashtide-rel-extract-abc'),
        CHECKSUMS_FILENAME,
        colonTmpDir,
      );
      expect(underColonTmp.ok).toBe(false);
      expect(underColonTmp.errors[0]).toContain(
        'Package directory does not exist or is not a directory',
      );
      expect(underColonTmp.errors[0]).not.toMatch(/raw-colon|resolved-colon|raw-reserved|resolved-reserved/i);

      // 3. Relative '.' inside directly colon-named root passes path-safety guard cleanly
      const dotUnderDirectColon = verifyDirectoryChecksumsWithInventory(
        '.',
        CHECKSUMS_FILENAME,
        {},
        directColonRoot,
      );
      expect(dotUnderDirectColon.result.ok).toBe(false);
      expect(dotUnderDirectColon.result.errors[0]).toContain(
        'Package directory does not exist or is not a directory',
      );
      expect(dotUnderDirectColon.result.errors[0]).not.toMatch(
        /raw-colon|resolved-colon|raw-reserved|resolved-reserved/i,
      );

      // 4. User-supplied colon/ADS or Windows reserved device segment MUST STILL be rejected even under colonRoot
      const userColon = verifyDirectoryChecksumsWithInventory(
        resolve(colonRoot, 'pkg:ads'),
        CHECKSUMS_FILENAME,
        {},
        colonRoot,
      );
      expect(userColon.result.ok).toBe(false);
      expect(userColon.result.errors[0]).toMatch(/raw-colon/i);

      const userReserved = verifyDirectoryChecksumsWithInventory(
        resolve(colonRoot, 'AUX'),
        CHECKSUMS_FILENAME,
        {},
        colonRoot,
      );
      expect(userReserved.result.ok).toBe(false);
      expect(userReserved.result.errors[0]).toMatch(/raw-reserved/i);

      const userReservedTraversal = verifyDirectoryChecksumsWithInventory(
        'aux/../pkg',
        CHECKSUMS_FILENAME,
        {},
        colonRoot,
      );
      expect(userReservedTraversal.result.ok).toBe(false);
      expect(userReservedTraversal.result.errors[0]).toMatch(/raw-reserved/i);

      // 5. Invalid baseDir values fail cleanly with Invalid baseDir
      for (const badBaseDir of ['', '   ', '/tmp/\nevil']) {
        const badRes = verifyDirectoryChecksumsWithInventory('pkg', CHECKSUMS_FILENAME, {}, badBaseDir);
        expect(badRes.result.ok).toBe(false);
        expect(badRes.result.errors[0]).toMatch(/Invalid baseDir/i);
      }

      // 6. verify.ts selects tmpdir for ZIP-extracted temp directories and baseDir for --dir
      expect(
        resolveVerifyChecksumBaseDir(
          resolve(colonTmpDir, 'ashtide-rel-extract-abc'),
          colonRoot,
          colonTmpDir,
        ),
      ).toBe(colonTmpDir);
      expect(resolveVerifyChecksumBaseDir(null, colonRoot, colonTmpDir)).toBe(colonRoot);
    } finally {
      if (origPlatformDesc !== undefined) {
        Object.defineProperty(process, 'platform', origPlatformDesc);
      }
    }

    // B-6a: Real filesystem end-to-end check of verifyReleaseArtifact baseDir resolution & validation
    await withTempDirAsync('ashtide-rel-b6a-', async (repoDir) => {
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );
      const identity = resolveBuildIdentity(repoDir, {
        env: { SOURCE_DATE_EPOCH: '1740000000', ASHTIDE_RELEASE_TAG: 'v0.1.0-b6a' },
      });
      const distDir = join(repoDir, 'dist');
      makeFakeDist(distDir, identity.versionTag, identity.git.shortSha, identity.buildDateIso);
      const pkg = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir: join(repoDir, 'rel'),
        identity,
      });

      // Relative dirPath resolves against explicit baseDir instead of process.cwd()
      const relStageVerify = await verifyReleaseArtifact({
        dirPath: `rel/${identity.artifactSlug}`,
        baseDir: repoDir,
        skipBrowser: true,
      });
      expect(relStageVerify.ok).toBe(true);
      expect(relStageVerify.checksumsOk).toBe(true);

      // Relative zipPath resolves against explicit baseDir and verifies ZIP-extracted temp dir cleanly
      const relZipVerify = await verifyReleaseArtifact({
        zipPath: `rel/${pkg.zipFileName}`,
        baseDir: repoDir,
        skipBrowser: true,
      });
      expect(relZipVerify.ok).toBe(true);
      expect(relZipVerify.checksumsOk).toBe(true);

      // Invalid baseDir / control-char dirPath / control-char zipPath reject fail-closed
      for (const badBaseDir of ['', '   ', '/tmp/\nevil']) {
        await expect(
          verifyReleaseArtifact({
            dirPath: `rel/${identity.artifactSlug}`,
            baseDir: badBaseDir,
            skipBrowser: true,
          }),
        ).rejects.toThrow(/Invalid baseDir/i);
      }
      await expect(
        verifyReleaseArtifact({
          dirPath: `\nrel/${identity.artifactSlug}\r`,
          baseDir: repoDir,
          skipBrowser: true,
        }),
      ).rejects.toThrow(/Invalid dirPath/i);
      await expect(
        verifyReleaseArtifact({
          zipPath: `\nrel/${pkg.zipFileName}\r`,
          baseDir: repoDir,
          skipBrowser: true,
        }),
      ).rejects.toThrow(/Invalid zipPath/i);
    });
  });

  it('[QA-1 & QA-5 audit] verifyReleaseArtifact forwards resolved tmpdir baseDir for POSIX/colon & relative TEMP without leaking, and rejects control-char subpath/chromePath', async () => {
    await withTempDirAsync('ashtide-qa1-verify-caller-', async (rootDir) => {
      const repoDir = join(rootDir, 'repo');
      const distDir = join(repoDir, 'dist');
      const releaseDir = join(repoDir, 'rel');
      mkdirSync(join(distDir, 'assets'), { recursive: true });
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'ashtide', version: '0.1.0' }),
        'utf8',
      );
      const identity = resolveBuildIdentity(repoDir, {
        env: { SOURCE_DATE_EPOCH: '1740000000' },
      });
      writeFileSync(
        join(distDir, 'index.html'),
        [
          '<!doctype html>',
          '<html><head>',
          `<meta name="ashtide-version" content="${identity.versionTag}">`,
          `<meta name="ashtide-commit" content="${identity.git.shortSha}">`,
          `<meta name="ashtide-build-epoch" content="${identity.buildDateIso}">`,
          '</head><body><div id="app"></div><script type="module" src="./assets/index-abc123.js"></script></body></html>',
        ].join(''),
        'utf8',
      );
      writeFileSync(join(distDir, 'assets', 'index-abc123.js'), 'console.log("ok");\n', 'utf8');

      const pkg = assembleReleasePackage(repoDir, {
        distDir,
        releaseDir,
        identity,
        env: { SOURCE_DATE_EPOCH: '1740000000' },
      });

      // 1. Caller forwarding under POSIX/colon temp root (on Windows, mocked 'linux' + unrelated cwd drive exposes C:/D: drive colon deterministically)
      const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
      const origCwd = process.cwd;
      const origTmpDir = process.env.TMPDIR;
      let posixColonTmp: string | null = null;
      try {
        if (process.platform === 'win32') {
          const tmpDrive = resolve(tmpdir()).slice(0, 1).toUpperCase();
          const unrelatedDrive = tmpDrive === 'Z' ? 'Y' : 'Z';
          Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
          process.cwd = () => `${unrelatedDrive}:\\__ashtide_unrelated_cwd__`;
        } else {
          posixColonTmp = join(rootDir, 'job:123', 'aux');
          mkdirSync(posixColonTmp, { recursive: true });
          process.env.TMPDIR = posixColonTmp;
        }
        const colonReport = await verifyReleaseArtifact({
          zipPath: pkg.zipPath,
          // Under mocked 'linux' on Windows, pass repoDir so ambient C:\ prefix on pkg.zipPath is stripped while process.cwd() stays on unrelatedDrive
          baseDir: repoDir,
          skipBrowser: true,
        });
        expect(colonReport.ok, `errors: ${colonReport.errors.join('; ')}`).toBe(true);
        expect(colonReport.checksumsOk).toBe(true);
      } finally {
        process.cwd = origCwd;
        if (origPlatformDesc !== undefined) {
          Object.defineProperty(process, 'platform', origPlatformDesc);
        }
        if (posixColonTmp !== null) {
          if (origTmpDir === undefined) delete process.env.TMPDIR;
          else process.env.TMPDIR = origTmpDir;
        }
      }

      // 2. Relative TEMP/TMP/TMPDIR must NOT double-prefix or leak extracted directories (kept inside rootDir or gitignored .vite/)
      const rootRelFromCwd = relative(process.cwd(), rootDir);
      const useRootDirParent = !isAbsolute(rootRelFromCwd);
      const viteFallbackDir = join(process.cwd(), '.vite');
      const viteExistedBefore = existsSync(viteFallbackDir);
      const relTmpParent = useRootDirParent ? rootDir : viteFallbackDir;
      let absRelTmp = '';
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (!useRootDirParent) {
          mkdirSync(viteFallbackDir, { recursive: true });
        }
        try {
          absRelTmp = mkdtempSync(join(relTmpParent, 'qa1-verify-rel-'));
          break;
        } catch (err) {
          if (
            useRootDirParent ||
            attempt === 2 ||
            !(err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'ENOENT')
          ) {
            throw err;
          }
        }
      }
      const relTmp = relative(process.cwd(), absRelTmp);
      const savedEnv = {
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        TMPDIR: process.env.TMPDIR,
      };
      try {
        expect(isAbsolute(relTmp)).toBe(false);
        process.env.TEMP = relTmp;
        process.env.TMP = relTmp;
        process.env.TMPDIR = relTmp;
        const relReport = await verifyReleaseArtifact({
          zipPath: pkg.zipPath,
          skipBrowser: true,
        });
        expect(relReport.ok, `errors: ${relReport.errors.join('; ')}`).toBe(true);
        expect(relReport.checksumsOk).toBe(true);
        expect(readdirSync(absRelTmp)).toEqual([]);
      } finally {
        for (const [k, v] of Object.entries(savedEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
        rmSync(absRelTmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
        if (!useRootDirParent && !viteExistedBefore) {
          try {
            rmdirSync(viteFallbackDir);
          } catch {
            // Atomic empty-dir check: ignore ENOTEMPTY/ENOENT/EBUSY under parallel workers
          }
        }
      }

      // 3. Control chars / blank in subpath, chromePath, and CHROME_PATH reject fail-closed before trimming
      expect(() => normalizeVerifySubpath('\n/ashtide-playtest/\r')).toThrow(/control characters/i);
      expect(() => normalizeVerifySubpath('/play\x00/')).toThrow(/control characters/i);
      expect(() => resolveChromeExecutable('\n/usr/bin/chrome\r')).toThrow(/control characters/i);
      expect(() => resolveChromeExecutable('')).toThrow(/Invalid chromePath/i);
      expect(() => resolveChromeExecutable('   ')).toThrow(/Invalid chromePath/i);
      const origChromeEnv = process.env.CHROME_PATH;
      try {
        process.env.CHROME_PATH = '\n/usr/bin/chrome\r';
        expect(() => resolveChromeExecutable()).toThrow(/Invalid CHROME_PATH.*control characters/i);
        process.env.CHROME_PATH = '/bad\x07chrome';
        expect(() => resolveChromeExecutable()).toThrow(/Invalid CHROME_PATH.*control characters/i);
        process.env.CHROME_PATH = '\t/usr/bin/chrome';
        expect(() => resolveChromeExecutable()).toThrow(/Invalid CHROME_PATH.*control characters/i);
        // Empty / space-only CHROME_PATH falls through identically to unset CHROME_PATH (asserted outside try/catch)
        delete process.env.CHROME_PATH;
        let baselineDetected: string | null = null;
        try {
          baselineDetected = resolveChromeExecutable();
        } catch (err) {
          expect(err instanceof Error ? err.message : String(err)).toMatch(
            /Could not locate Chrome\/Edge executable/i,
          );
        }
        for (const blankEnv of ['', '   ']) {
          process.env.CHROME_PATH = blankEnv;
          if (baselineDetected !== null) {
            const detected = resolveChromeExecutable();
            expect(detected).toBe(baselineDetected);
            expect(detected.length).toBeGreaterThan(0);
          } else {
            expect(() => resolveChromeExecutable()).toThrow(
              /Could not locate Chrome\/Edge executable/i,
            );
          }
        }
      } finally {
        if (origChromeEnv === undefined) delete process.env.CHROME_PATH;
        else process.env.CHROME_PATH = origChromeEnv;
      }
      await expect(
        verifyReleaseArtifact({
          zipPath: pkg.zipPath,
          subpath: '\n/ashtide-playtest/\r',
          skipBrowser: true,
        }),
      ).rejects.toThrow(/control characters/i);
      for (const badChrome of ['', '   ', '\t\n', '\n/usr/bin/chrome\r', '/bad\x00chrome']) {
        await expect(
          verifyReleaseArtifact({
            zipPath: pkg.zipPath,
            chromePath: badChrome,
            skipBrowser: true,
          }),
        ).rejects.toThrow(/Invalid chromePath/i);
      }
    });
  });

  it('[R181-1] ZIP and checksum path-collision trackers stay O(N) on deep paths and preserve exact collision semantics', () => {
    const buildRawZip = (
      specs: readonly {
        name: string;
        data?: Uint8Array;
        method?: number;
        uncompressedSize?: number;
        crcOverride?: number;
        externalAttrs?: number;
      }[],
    ): Uint8Array => {
      const lfhChunks: Uint8Array[] = [];
      const cdChunks: Uint8Array[] = [];
      let localOffset = 0;
      for (const spec of specs) {
        const nameBytes = TEXT_ENCODER.encode(spec.name);
        const payload = spec.data ?? new Uint8Array(0);
        const method = spec.method ?? 0;
        const uncompSize = spec.uncompressedSize ?? payload.byteLength;
        const entryCrc = spec.crcOverride ?? crc32(payload);
        const lfh = new Uint8Array(30 + nameBytes.byteLength + payload.byteLength);
        const lv = new DataView(lfh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, method, true);
        lv.setUint32(14, entryCrc, true);
        lv.setUint32(18, payload.byteLength, true);
        lv.setUint32(22, uncompSize, true);
        lv.setUint16(26, nameBytes.byteLength, true);
        lfh.set(nameBytes, 30);
        lfh.set(payload, 30 + nameBytes.byteLength);
        lfhChunks.push(lfh);

        const cd = new Uint8Array(46 + nameBytes.byteLength);
        const cv = new DataView(cd.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, (3 << 8) | 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, method, true);
        cv.setUint32(16, entryCrc, true);
        cv.setUint32(20, payload.byteLength, true);
        cv.setUint32(24, uncompSize, true);
        cv.setUint16(28, nameBytes.byteLength, true);
        cv.setUint32(38, spec.externalAttrs ?? 0, true);
        cv.setUint32(42, localOffset, true);
        cd.set(nameBytes, 46);
        cdChunks.push(cd);

        localOffset += lfh.byteLength;
      }
      const cdSize = cdChunks.reduce((s, c) => s + c.byteLength, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, specs.length, true);
      ev.setUint16(10, specs.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, localOffset, true);

      const out = new Uint8Array(localOffset + cdSize + 22);
      let pos = 0;
      for (const c of [...lfhChunks, ...cdChunks, eocd]) {
        out.set(c, pos);
        pos += c.byteLength;
      }
      return out;
    };

    // 1. Deep nesting (depth = 8_000): O(total path bytes) fast completion & bounded heap growth
    const deepPrefix = 'a/'.repeat(8_000);
    const deepFileA = `${deepPrefix}x`;
    const deepFileB = `${deepPrefix}y`;
    const deepZip = buildRawZip([
      { name: deepFileA, data: new Uint8Array(0) },
      { name: deepFileB, data: new Uint8Array(0) },
    ]);

    const zipHeapBefore = process.memoryUsage().heapUsed;
    const zipStart = performance.now();
    const deepParsedZip = readZipEntries(deepZip);
    const zipDurationMs = performance.now() - zipStart;
    const zipHeapDelta = process.memoryUsage().heapUsed - zipHeapBefore;

    expect(deepParsedZip.map((e) => e.path)).toEqual([deepFileA, deepFileB]);
    expect(zipDurationMs).toBeLessThan(2_000);
    expect(zipHeapDelta).toBeLessThan(64 * 1024 * 1024);

    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    const deepChecksumsText = `${hashA}  ${deepFileA}\n${hashB}  ${deepFileB}\n`;

    const chkHeapBefore = process.memoryUsage().heapUsed;
    const chkStart = performance.now();
    const deepParsedChecksums = parseChecksumsFile(deepChecksumsText);
    const chkDurationMs = performance.now() - chkStart;
    const chkHeapDelta = process.memoryUsage().heapUsed - chkHeapBefore;

    expect(deepParsedChecksums.map((e) => e.relativePath)).toEqual([deepFileA, deepFileB]);
    expect(chkDurationMs).toBeLessThan(2_000);
    expect(chkHeapDelta).toBeLessThan(64 * 1024 * 1024);

    // createDeterministicZip & formatChecksumsFile also handle depth = 8_000 cleanly
    const deepCreatedZip = createDeterministicZip([{ path: deepFileA, data: new Uint8Array(0) }]);
    expect(readZipEntries(deepCreatedZip).map((e) => e.path)).toEqual([deepFileA]);
    expect(formatChecksumsFile([{ relativePath: deepFileA, sha256: hashA }])).toBe(
      `${hashA}  ${deepFileA}\n`,
    );

    // 2. Every collision case still throws identical error messages across ZIP & CHECKSUMS
    // Exact duplicate file
    expect(() =>
      readZipEntries(buildRawZip([{ name: 'assets/app.js' }, { name: 'assets/app.js' }])),
    ).toThrow('Duplicate or case-colliding ZIP entry path: "assets/app.js"');
    expect(() =>
      parseChecksumsFile(`${hashA}  assets/app.js\n${hashB}  assets/app.js\n`),
    ).toThrow('Duplicate or case-colliding path in CHECKSUMS.sha256: "assets/app.js"');

    // Case collision in ancestor directory
    expect(() =>
      readZipEntries(buildRawZip([{ name: 'assets/sub/a.js' }, { name: 'assets/SUB/b.js' }])),
    ).toThrow('Case-colliding ZIP directory path "assets/SUB" conflicts with "assets/sub"');
    expect(() =>
      parseChecksumsFile(`${hashA}  assets/sub/a.js\n${hashB}  assets/SUB/b.js\n`),
    ).toThrow('Case-colliding directory path "assets/SUB" conflicts with "assets/sub" in CHECKSUMS.sha256');

    // Case collision in leaf filename
    expect(() =>
      readZipEntries(buildRawZip([{ name: 'assets/app.js' }, { name: 'assets/APP.js' }])),
    ).toThrow('Duplicate or case-colliding ZIP entry path: "assets/APP.js"');
    expect(() =>
      parseChecksumsFile(`${hashA}  assets/app.js\n${hashB}  assets/APP.js\n`),
    ).toThrow('Duplicate or case-colliding path in CHECKSUMS.sha256: "assets/APP.js"');

    // File-under-file collision (file then nested path under it)
    expect(() =>
      readZipEntries(buildRawZip([{ name: 'assets/app' }, { name: 'assets/app/child.js' }])),
    ).toThrow('ZIP path collides between file and directory: "assets/app/child.js"');
    expect(() =>
      parseChecksumsFile(`${hashA}  assets/app\n${hashB}  assets/app/child.js\n`),
    ).toThrow('Path collides between file and directory in CHECKSUMS.sha256: "assets/app/child.js"');

    // File-over-implicit-directory collision (nested path then file at directory path)
    expect(() =>
      readZipEntries(buildRawZip([{ name: 'assets/app/child.js' }, { name: 'assets/app' }])),
    ).toThrow('ZIP path collides between file and directory: "assets/app"');
    expect(() =>
      parseChecksumsFile(`${hashA}  assets/app/child.js\n${hashB}  assets/app\n`),
    ).toThrow('Path collides between file and directory in CHECKSUMS.sha256: "assets/app"');

    // Dir-over-file & file-over-explicit-dir & explicit dir vs implicit dir
    const dirAttrs = (0o040755 << 16) >>> 0;
    expect(() =>
      readZipEntries(
        buildRawZip([
          { name: 'assets/app' },
          { name: 'assets/app/', externalAttrs: dirAttrs },
        ]),
      ),
    ).toThrow('ZIP path collides between file and directory: "assets/app"');
    expect(() =>
      readZipEntries(
        buildRawZip([
          { name: 'assets/app/', externalAttrs: dirAttrs },
          { name: 'assets/app' },
        ]),
      ),
    ).toThrow('ZIP path collides between file and directory: "assets/app"');
    expect(() =>
      readZipEntries(
        buildRawZip([
          { name: 'assets/', externalAttrs: dirAttrs },
          { name: 'assets/', externalAttrs: dirAttrs },
        ]),
      ),
    ).toThrow('Duplicate or case-colliding ZIP directory entry: "assets/"');
    expect(() =>
      readZipEntries(
        buildRawZip([
          { name: 'assets/', externalAttrs: dirAttrs },
          { name: 'ASSETS/', externalAttrs: dirAttrs },
        ]),
      ),
    ).toThrow('Case-colliding ZIP directory path "ASSETS" conflicts with "assets"');

    // Implicit directory followed by same-cased explicit directory succeeds once, then rejects duplicate
    expect(
      readZipEntries(
        buildRawZip([
          { name: 'assets/app.js' },
          { name: 'assets/', externalAttrs: dirAttrs },
        ]),
      ).map((e) => e.path),
    ).toEqual(['assets/app.js']);
    expect(() =>
      readZipEntries(
        buildRawZip([
          { name: 'assets/app.js' },
          { name: 'assets/', externalAttrs: dirAttrs },
          { name: 'assets/', externalAttrs: dirAttrs },
        ]),
      ),
    ).toThrow('Duplicate or case-colliding ZIP directory entry: "assets/"');
  });

  it('[R181-2] verifyDirectoryChecksumsWithInventory rejects Windows device-prefix and drive-relative baseDir', () => {
    for (const badBaseDir of [
      '\\\\?\\C:\\tmp',
      '\\\\.\\pipe',
      '\\\\?\\UNC\\server\\share',
      '//?/D:/tmp',
      'C:rel',
      null as unknown as string,
    ]) {
      const res = verifyDirectoryChecksumsWithInventory('pkg', CHECKSUMS_FILENAME, {}, badBaseDir);
      expect(res.result.ok, `expected rejection for baseDir=${JSON.stringify(badBaseDir)}`).toBe(false);
      expect(res.result.errors[0]).toMatch(/Invalid baseDir/i);
    }
  });

  it('[R181-4] readZipEntries rejects trailing unconsumed bytes inside DEFLATE file and directory payloads', () => {
    const buildSingleDeflateZip = (params: {
      name: string;
      compressedPayload: Uint8Array;
      uncompressedSize: number;
      crcValue: number;
      externalAttrs: number;
    }): Uint8Array => {
      const nameBytes = TEXT_ENCODER.encode(params.name);
      const comp = params.compressedPayload;
      const lfhLen = 30 + nameBytes.byteLength + comp.byteLength;
      const cdLen = 46 + nameBytes.byteLength;
      const out = new Uint8Array(lfhLen + cdLen + 22);
      const dv = new DataView(out.buffer);

      // LFH
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 8, true); // DEFLATE
      dv.setUint32(14, params.crcValue, true);
      dv.setUint32(18, comp.byteLength, true);
      dv.setUint32(22, params.uncompressedSize, true);
      dv.setUint16(26, nameBytes.byteLength, true);
      out.set(nameBytes, 30);
      out.set(comp, 30 + nameBytes.byteLength);

      // CD
      const cdOffset = lfhLen;
      dv.setUint32(cdOffset, 0x02014b50, true);
      dv.setUint16(cdOffset + 4, (3 << 8) | 20, true);
      dv.setUint16(cdOffset + 6, 20, true);
      dv.setUint16(cdOffset + 8, 0x0800, true);
      dv.setUint16(cdOffset + 10, 8, true); // DEFLATE
      dv.setUint32(cdOffset + 16, params.crcValue, true);
      dv.setUint32(cdOffset + 20, comp.byteLength, true);
      dv.setUint32(cdOffset + 24, params.uncompressedSize, true);
      dv.setUint16(cdOffset + 28, nameBytes.byteLength, true);
      dv.setUint32(cdOffset + 38, params.externalAttrs, true);
      dv.setUint32(cdOffset + 42, 0, true);
      out.set(nameBytes, cdOffset + 46);

      // EOCD
      const eocdOffset = cdOffset + cdLen;
      dv.setUint32(eocdOffset, 0x06054b50, true);
      dv.setUint16(eocdOffset + 8, 1, true);
      dv.setUint16(eocdOffset + 10, 1, true);
      dv.setUint32(eocdOffset + 12, cdLen, true);
      dv.setUint32(eocdOffset + 16, cdOffset, true);
      return out;
    };

    // 1. DEFLATE file entry with trailing unconsumed bytes inside compressedSize (and valid CRC-32 of inflated data)
    const rawFileData = TEXT_ENCODER.encode('Ashtide DEFLATE trailing-byte payload check!\n'.repeat(8));
    const cleanDeflatedFile = deflateRawSync(rawFileData);
    const trailingDeflatedFile = new Uint8Array(cleanDeflatedFile.byteLength + 4);
    trailingDeflatedFile.set(cleanDeflatedFile, 0);
    trailingDeflatedFile.set([0xde, 0xad, 0xbe, 0xef], cleanDeflatedFile.byteLength);

    const cleanFileZip = buildSingleDeflateZip({
      name: 'hello.txt',
      compressedPayload: cleanDeflatedFile,
      uncompressedSize: rawFileData.byteLength,
      crcValue: crc32(rawFileData),
      externalAttrs: (0o100644 << 16) >>> 0,
    });
    expect(readZipEntries(cleanFileZip)[0]?.data).toEqual(rawFileData);

    const trailingFileZip = buildSingleDeflateZip({
      name: 'hello.txt',
      compressedPayload: trailingDeflatedFile,
      uncompressedSize: rawFileData.byteLength,
      crcValue: crc32(rawFileData),
      externalAttrs: (0o100644 << 16) >>> 0,
    });
    expect(() => readZipEntries(trailingFileZip)).toThrow(/trailing unconsumed/i);

    // 2. Explicit DEFLATE directory entry with trailing unconsumed bytes inside compressedSize
    const cleanDirPayload = new Uint8Array([0x03, 0x00]); // valid empty raw DEFLATE stream
    const trailingDirPayload = new Uint8Array([0x03, 0x00, 0xca, 0xfe]);

    const cleanDirZip = buildSingleDeflateZip({
      name: 'assets/',
      compressedPayload: cleanDirPayload,
      uncompressedSize: 0,
      crcValue: 0,
      externalAttrs: (0o040755 << 16) >>> 0,
    });
    expect(readZipEntries(cleanDirZip)).toEqual([]);

    const trailingDirZip = buildSingleDeflateZip({
      name: 'assets/',
      compressedPayload: trailingDirPayload,
      uncompressedSize: 0,
      crcValue: 0,
      externalAttrs: (0o040755 << 16) >>> 0,
    });
    expect(() => readZipEntries(trailingDirZip)).toThrow(/trailing unconsumed/i);
  });

  it('[R181-5] blocks Windows superscript DOS device names (COM¹/²/³, LPT¹/²/³) while allowing normal filenames', () => {
    const superscriptDevices = [
      'COM\u00b9',
      'COM\u00b2.txt',
      'COM\u00b3 .js',
      'LPT\u00b9',
      'LPT\u00b2.txt',
      'LPT\u00b3',
      'assets/com\u00b9.js',
      'assets/lpt\u00b2 .txt',
    ];
    for (const bad of superscriptDevices) {
      expect(
        hasWindowsReservedDeviceSegment(bad),
        `hasWindowsReservedDeviceSegment should flag ${JSON.stringify(bad)}`,
      ).toBe(true);
      expect(
        () => normalizeZipEntryPath(bad),
        `normalizeZipEntryPath should reject ${JSON.stringify(bad)}`,
      ).toThrow(/Windows-reserved/i);
    }

    for (const ok of ['COM40.js', 'LPT00.txt', 'assets/COM10.js', 'assets/LPT99.txt']) {
      expect(hasWindowsReservedDeviceSegment(ok)).toBe(false);
      expect(normalizeZipEntryPath(ok)).toBe(ok);
    }
  });

  it('[R181-6] runReleasePipeline and parseReleaseCliArgs reject invalid chromePath up-front before running builds', async () => {
    // CLI flag validation rejects Windows device prefix and drive-relative --chrome-path values
    for (const badCliChrome of [
      'C:chrome.exe',
      '\\\\?\\C:\\chrome.exe',
      '\\\\.\\pipe\\chrome',
      '//?/D:/chrome.exe',
    ]) {
      expect(
        () => parseReleaseCliArgs([`--chrome-path=${badCliChrome}`]),
        `parseReleaseCliArgs should reject --chrome-path=${badCliChrome}`,
      ).toThrow(/Invalid chromePath/i);
    }
    expect(() => parseReleaseCliArgs(['--chrome-path='])).toThrow(/Missing value for flag --chrome-path/i);
    expect(parseReleaseCliArgs(['--chrome-path= /usr/bin/chrome ']).chromePath).toBe('/usr/bin/chrome');

    await withTempDirAsync('ashtide-r181-6-chrome-', async (fixtureRoot) => {
      // Seed a fake vite binary that writes build-ran.txt if Gate #3 ever executes
      writeFileSync(
        join(fixtureRoot, 'package.json'),
        JSON.stringify({ name: 'ashtide-r181-6-fixture', version: '0.1.0', type: 'module' }),
        'utf8',
      );
      const fakeViteDir = join(fixtureRoot, 'node_modules', 'vite', 'bin');
      mkdirSync(fakeViteDir, { recursive: true });
      writeFileSync(
        join(fixtureRoot, 'node_modules', 'vite', 'package.json'),
        JSON.stringify({ name: 'vite', version: '8.4.0' }),
        'utf8',
      );
      const sentinelPath = join(fixtureRoot, 'build-ran.txt');
      writeFileSync(
        join(fakeViteDir, 'vite.js'),
        `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(sentinelPath)}, 'RAN', 'utf8');\n`,
        'utf8',
      );

      const baseArgs = parseReleaseCliArgs(['--skip-checks', '--no-repro', '--smoke']);
      for (const badChrome of [
        '',
        '   ',
        '\n/bin/chrome',
        'C:chrome.exe',
        '\\\\?\\C:\\chrome.exe',
        '\\\\.\\pipe\\chrome',
        null as unknown as string,
      ]) {
        await expect(
          runReleasePipeline(fixtureRoot, { ...baseArgs, chromePath: badChrome }),
          `runReleasePipeline should reject chromePath=${JSON.stringify(badChrome)}`,
        ).rejects.toThrow(/Invalid chromePath/i);
      }
      expect(existsSync(sentinelPath)).toBe(false);
    });
  });

  it('[R183-2] verifyReleaseArtifact, parseVerifyCliArgs, resolveChromeExecutable & runVerifyCli enforce assertSafeBaseDir and chromePath parity', async () => {
    // 1. verifyReleaseArtifact rejects unsafe baseDir values via shared assertSafeBaseDir
    for (const badBaseDir of [
      '',
      '   ',
      '/tmp/\nevil',
      '\\\\?\\C:\\tmp',
      '\\\\.\\pipe',
      '\\\\?\\UNC\\server\\share',
      '//?/D:/tmp',
      'C:rel',
      null as unknown as string,
    ]) {
      await expect(
        verifyReleaseArtifact({
          dirPath: 'dist',
          baseDir: badBaseDir,
          skipBrowser: true,
        }),
        `verifyReleaseArtifact should reject baseDir=${JSON.stringify(badBaseDir)}`,
      ).rejects.toThrow(/Invalid baseDir/i);
    }

    // 2. verifyReleaseArtifact rejects Windows device-prefix, drive-relative, blank, control-char, and non-string chromePath
    for (const badChrome of [
      '',
      '   ',
      '\n/bin/chrome',
      'C:chrome.exe',
      '\\\\?\\C:\\chrome.exe',
      '\\\\.\\pipe\\chrome',
      '\\\\?\\UNC\\server\\share\\chrome.exe',
      '//?/D:/chrome.exe',
      null as unknown as string,
    ]) {
      await expect(
        verifyReleaseArtifact({
          dirPath: 'dist',
          chromePath: badChrome,
          skipBrowser: true,
        }),
        `verifyReleaseArtifact should reject chromePath=${JSON.stringify(badChrome)}`,
      ).rejects.toThrow(/Invalid chromePath/i);
    }

    // 3. parseVerifyCliArgs enforces identical --chrome-path validation while allowing valid absolute paths
    for (const badCliChrome of [
      'C:chrome.exe',
      '\\\\?\\C:\\chrome.exe',
      '\\\\.\\pipe\\chrome',
      '\\\\?\\UNC\\server\\share\\chrome.exe',
      '//?/D:/chrome.exe',
    ]) {
      expect(
        () => parseVerifyCliArgs([`--chrome-path=${badCliChrome}`]),
        `parseVerifyCliArgs should reject --chrome-path=${badCliChrome}`,
      ).toThrow(/Invalid chromePath/i);
    }
    expect(() => parseVerifyCliArgs(['--chrome-path='])).toThrow(/Missing value for flag --chrome-path/i);
    expect(parseVerifyCliArgs(['--chrome-path= /usr/bin/chrome ']).chromePath).toBe('/usr/bin/chrome');
    if (process.platform === 'win32') {
      expect(
        parseVerifyCliArgs(['--chrome-path=C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'])
          .chromePath,
      ).toBe('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
    }

    // 4. resolveChromeExecutable rejects device-prefix & drive-relative paths in both explicitPath and CHROME_PATH env
    const origChromeEnv = process.env.CHROME_PATH;
    try {
      for (const badChrome of [
        'C:chrome.exe',
        '\\\\?\\C:\\chrome.exe',
        '\\\\.\\pipe\\chrome',
        '\\\\?\\UNC\\server\\share\\chrome.exe',
        '//?/D:/chrome.exe',
      ]) {
        expect(
          () => resolveChromeExecutable(badChrome),
          `resolveChromeExecutable should reject explicit ${badChrome}`,
        ).toThrow(/Invalid chromePath/i);
        process.env.CHROME_PATH = badChrome;
        expect(
          () => resolveChromeExecutable(),
          `resolveChromeExecutable should reject CHROME_PATH=${badChrome}`,
        ).toThrow(/Invalid CHROME_PATH/i);
      }
      // Valid absolute platform path passes validation (fails only on file existence)
      const validMissingPlatformPath =
        process.platform === 'win32'
          ? 'C:\\Program Files\\AshtideNonExistentBrowser\\chrome.exe'
          : '/usr/local/bin/ashtide-nonexistent-browser';
      expect(() => resolveChromeExecutable(validMissingPlatformPath)).toThrow(
        /Explicit Chrome executable not found or not a file/i,
      );
      process.env.CHROME_PATH = validMissingPlatformPath;
      expect(() => resolveChromeExecutable()).toThrow(/CHROME_PATH does not exist or is not a file/i);
    } finally {
      if (origChromeEnv === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = origChromeEnv;
    }

    // 5. runVerifyCli validates projectRoot via assertSafeBaseDir inside try/catch (never bypasses or throws uncaught in --json mode)
    const logs: string[] = [];
    const errs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...a) => errs.push(a.join(' ')));
    try {
      for (const badRoot of [
        '',
        '   ',
        'C:rel',
        '\\\\.\\pipe',
        '\\\\?\\C:\\tmp',
        '//?/D:/tmp',
        '/tmp/\nevil',
        null as unknown as string,
      ]) {
        for (const argv of [
          ['--dir=dist', '--skip-browser', '--json'],
          ['--skip-browser', '--json'],
        ]) {
          logs.length = 0;
          errs.length = 0;
          const exitCode = await runVerifyCli(argv, badRoot);
          expect(
            exitCode,
            `runVerifyCli(${JSON.stringify(argv)}, ${JSON.stringify(badRoot)}) should return 1`,
          ).toBe(1);
          expect(errs).toHaveLength(0);
          expect(logs.length).toBeGreaterThan(0);
          const parsed = JSON.parse(logs[0]!) as { ok: boolean; errors: string[] };
          expect(parsed.ok).toBe(false);
          expect(parsed.errors[0]).toMatch(/Invalid baseDir/i);
        }

        await expect(
          runVerifyCli(['--dir=dist', '--skip-browser'], badRoot),
          `runVerifyCli non-json should reject projectRoot=${JSON.stringify(badRoot)}`,
        ).rejects.toThrow(/Invalid baseDir/i);
      }

      // Invalid --chrome-path in --json mode also emits structured JSON error and returns 1
      logs.length = 0;
      errs.length = 0;
      const badChromeExit = await runVerifyCli(['--dir=dist', '--chrome-path=C:chrome.exe', '--json']);
      expect(badChromeExit).toBe(1);
      expect(errs).toHaveLength(0);
      const parsedChromeErr = JSON.parse(logs[0]!) as { ok: boolean; errors: string[] };
      expect(parsedChromeErr.ok).toBe(false);
      expect(parsedChromeErr.errors[0]).toMatch(/Invalid chromePath/i);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('[R188 / R187-1] verifyReleaseArtifact & parseVerifyCliArgs reject unsafe dirPath/zipPath (non-string, device-prefix, drive-relative, ADS, reserved device)', async () => {
    const unsafeRuntimePaths: readonly unknown[] = [
      null,
      123,
      '',
      '   ',
      '\ndist',
      'dist\x00',
      '\\\\?\\C:\\tmp',
      '\\\\.\\pipe\\pkg',
      '\\\\?\\UNC\\server\\share\\pkg',
      '//?/D:/tmp',
      '//./pipe/pkg',
      'C:rel',
      'C:',
      'pkg.zip::$DATA',
      'CON',
      'COM\u00b9',
      'sub/LPT\u00b2/pkg',
    ];

    for (const badPath of unsafeRuntimePaths) {
      await expect(
        verifyReleaseArtifact({
          dirPath: badPath as string,
          skipBrowser: false,
        }),
        `verifyReleaseArtifact should reject dirPath=${JSON.stringify(badPath)}`,
      ).rejects.toThrow(/Invalid dirPath/i);

      await expect(
        verifyReleaseArtifact({
          zipPath: badPath as string,
          skipBrowser: false,
        }),
        `verifyReleaseArtifact should reject zipPath=${JSON.stringify(badPath)}`,
      ).rejects.toThrow(/Invalid zipPath/i);
    }

    // parseVerifyCliArgs fails fast on device-prefix and drive-relative --dir / --zip values
    for (const badCliPath of [
      '\\\\?\\C:\\tmp',
      '\\\\.\\pipe\\pkg',
      '\\\\?\\UNC\\server\\share\\pkg',
      '//?/D:/tmp',
      '//./pipe/pkg',
      'C:rel',
      'C:',
    ]) {
      expect(
        () => parseVerifyCliArgs([`--dir=${badCliPath}`]),
        `parseVerifyCliArgs should reject --dir=${badCliPath}`,
      ).toThrow(/Invalid dirPath/i);
      expect(
        () => parseVerifyCliArgs(['--dir', badCliPath]),
        `parseVerifyCliArgs should reject --dir ${badCliPath}`,
      ).toThrow(/Invalid dirPath/i);
      expect(
        () => parseVerifyCliArgs([`--zip=${badCliPath}`]),
        `parseVerifyCliArgs should reject --zip=${badCliPath}`,
      ).toThrow(/Invalid zipPath/i);
      expect(
        () => parseVerifyCliArgs(['--zip', badCliPath]),
        `parseVerifyCliArgs should reject --zip ${badCliPath}`,
      ).toThrow(/Invalid zipPath/i);
    }

    // Preserve existing Missing value errors on empty --dir= / --zip= and allow valid paths
    expect(() => parseVerifyCliArgs(['--dir='])).toThrow(/Missing value for flag --dir/i);
    expect(() => parseVerifyCliArgs(['--zip='])).toThrow(/Missing value for flag --zip/i);
    expect(parseVerifyCliArgs(['--dir=C:\\release\\pkg']).dirPath).toBe('C:\\release\\pkg');
    expect(parseVerifyCliArgs(['--zip= /tmp/ashtide-playable.zip ']).zipPath).toBe(
      '/tmp/ashtide-playable.zip',
    );

    // Verify ambient POSIX colon baseDir does not false-positive on valid relative/in-base zipPath while user ADS/reserved still fail
    const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    try {
      const colonBase = resolve('/builds/org:ashtide');
      const okMissing = await verifyReleaseArtifact({
        zipPath: resolve(colonBase, 'rel/missing.zip'),
        baseDir: colonBase,
        skipBrowser: true,
      });
      expect(okMissing.ok).toBe(false);
      expect(okMissing.errors[0]).toMatch(/Release ZIP archive not found/i);

      await expect(
        verifyReleaseArtifact({
          zipPath: resolve(colonBase, 'rel/pkg.zip::$DATA'),
          baseDir: colonBase,
          skipBrowser: true,
        }),
      ).rejects.toThrow(/Invalid zipPath/i);
      await expect(
        verifyReleaseArtifact({
          dirPath: resolve(colonBase, 'COM\u00b9'),
          baseDir: colonBase,
          skipBrowser: true,
        }),
      ).rejects.toThrow(/Invalid dirPath/i);
    } finally {
      if (origPlatformDesc !== undefined) {
        Object.defineProperty(process, 'platform', origPlatformDesc);
      }
    }

    // runVerifyCli --json catches ADS / reserved-device dirPath & zipPath cleanly and exits 1
    const logs: string[] = [];
    const errs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...a) => errs.push(a.join(' ')));
    try {
      for (const [flag, pattern] of [
        ['--zip=pkg.zip::$DATA', /Invalid zipPath/i],
        ['--zip=CON', /Invalid zipPath/i],
        ['--dir=pkg.zip::$DATA', /Invalid dirPath/i],
        ['--dir=COM\u00b9', /Invalid dirPath/i],
        ['--dir=C:rel', /Invalid dirPath/i],
        ['--zip=\\\\?\\C:\\tmp', /Invalid zipPath/i],
      ] as const) {
        logs.length = 0;
        errs.length = 0;
        const exitCode = await runVerifyCli([flag, '--skip-browser', '--json']);
        expect(exitCode, `runVerifyCli(${flag}) should return 1`).toBe(1);
        expect(errs).toHaveLength(0);
        const parsed = JSON.parse(logs[0]!) as { ok: boolean; errors: string[] };
        expect(parsed.ok).toBe(false);
        expect(parsed.errors[0]).toMatch(pattern);
      }
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('[R188 / R187-3] runReleaseCli, runReleasePipeline, and discoverReleaseGateTestFiles validate projectRoot via assertSafeBaseDir', async () => {
    const badRoots: readonly unknown[] = [
      '',
      '   ',
      '\\\\?\\C:\\tmp',
      '\\\\.\\pipe',
      '//?/D:/tmp',
      'C:rel',
      '/tmp/\nevil',
      null,
    ];
    const parsedArgs = parseReleaseCliArgs(['--skip-checks', '--no-repro']);
    const logs: string[] = [];
    const errs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...a) => errs.push(a.join(' ')));
    try {
      for (const badRoot of badRoots) {
        expect(
          () => discoverReleaseGateTestFiles(badRoot as string),
          `discoverReleaseGateTestFiles should reject ${JSON.stringify(badRoot)}`,
        ).toThrow(/Invalid baseDir/i);

        await expect(
          runReleasePipeline(badRoot as string, parsedArgs),
          `runReleasePipeline should reject ${JSON.stringify(badRoot)}`,
        ).rejects.toThrow(/Invalid baseDir/i);

        logs.length = 0;
        errs.length = 0;
        const exitCode = await runReleaseCli(['--json'], badRoot as string);
        expect(
          exitCode,
          `runReleaseCli(['--json'], ${JSON.stringify(badRoot)}) should return 1`,
        ).toBe(1);
        expect(errs).toHaveLength(0);
        expect(logs.length).toBeGreaterThan(0);
        const parsed = JSON.parse(logs[0]!) as { ok: boolean; errors: string[] };
        expect(parsed.ok).toBe(false);
        expect(parsed.errors[0]).toMatch(/Invalid baseDir/i);

        await expect(
          runReleaseCli(['--skip-checks', '--no-repro'], badRoot as string),
          `runReleaseCli non-json should reject ${JSON.stringify(badRoot)}`,
        ).rejects.toThrow(/Invalid baseDir/i);
      }
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('[R191-2] stripSharedBasePrefix & inspectPathColonAndReservedDevice allow POSIX target === baseDir while still rejecting hazardous leaves', async () => {
    expect(stripSharedBasePrefix('/builds/org:ashtide', '/builds/org:ashtide')).toBe('');
    expect(stripSharedBasePrefix('/builds/org:ashtide', '/builds/org:ashtide/')).toBe('');
    expect(stripSharedBasePrefix('/builds/org:ashtide/', '/builds/org:ashtide')).toBe('');
    expect(stripSharedBasePrefix('/tmp/aux', '/tmp/aux')).toBe('');
    expect(stripSharedBasePrefix('/tmp/aux', '/tmp/aux/')).toBe('');
    expect(stripSharedBasePrefix('/builds/org:ashtide', '/builds/org:ashtide/CON')).toBe('CON');
    expect(stripSharedBasePrefix('/builds/org:ashtide', '/builds/org:ashtide/a:b')).toBe('a:b');

    expect(
      inspectPathColonAndReservedDevice(
        '/builds/org:ashtide',
        '/builds/org:ashtide',
        '/builds/org:ashtide',
        'linux',
      ),
    ).toBeNull();
    expect(
      inspectPathColonAndReservedDevice(
        '/builds/org:ashtide/',
        '/builds/org:ashtide',
        '/builds/org:ashtide',
        'linux',
      ),
    ).toBeNull();
    expect(
      inspectPathColonAndReservedDevice('/tmp/aux', '/tmp/aux', '/tmp/aux', 'linux'),
    ).toBeNull();
    expect(
      inspectPathColonAndReservedDevice('/tmp/aux/', '/tmp/aux', '/tmp/aux', 'linux'),
    ).toBeNull();
    expect(
      inspectPathColonAndReservedDevice(
        '/builds/org:ashtide/CON',
        '/builds/org:ashtide/CON',
        '/builds/org:ashtide',
        'linux',
      ),
    ).toBe('raw-reserved');
    expect(
      inspectPathColonAndReservedDevice(
        '/builds/org:ashtide/a:b',
        '/builds/org:ashtide/a:b',
        '/builds/org:ashtide',
        'linux',
      ),
    ).toBe('raw-colon');

    const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    try {
      const colonDir = resolve('/builds/org:ashtide');
      const auxDir = resolve('/tmp/aux');

      const colonRes = await verifyReleaseArtifact({
        dirPath: colonDir,
        baseDir: colonDir,
        skipBrowser: true,
      });
      expect(colonRes.ok).toBe(false);
      expect(colonRes.errors[0]).toMatch(/Release package directory not found/i);

      const auxRes = await verifyReleaseArtifact({
        dirPath: auxDir,
        baseDir: auxDir,
        skipBrowser: true,
      });
      expect(auxRes.ok).toBe(false);
      expect(auxRes.errors[0]).toMatch(/Release package directory not found/i);

      await expect(
        verifyReleaseArtifact({
          dirPath: resolve(colonDir, 'CON'),
          baseDir: colonDir,
          skipBrowser: true,
        }),
      ).rejects.toThrow(/Invalid dirPath/i);
      await expect(
        verifyReleaseArtifact({
          dirPath: resolve(colonDir, 'a:b'),
          baseDir: colonDir,
          skipBrowser: true,
        }),
      ).rejects.toThrow(/Invalid dirPath/i);
    } finally {
      if (origPlatformDesc !== undefined) {
        Object.defineProperty(process, 'platform', origPlatformDesc);
      }
    }
  });

  it('[R191-8] assertSafeBaseDir blocks win32 NTFS ADS and Windows reserved device segments while allowing POSIX colon/reserved workspaces', () => {
    for (const badWinBase of [
      'C:\\repo\\foo::$DATA',
      'C:\\repo\\bar:ads',
      'CON',
      'C:\\repo\\COM\u00b9',
      'sub/LPT\u00b2/ws',
      '/builds/org:ashtide',
      '/tmp/aux',
    ]) {
      expect(
        () => assertSafeBaseDir(badWinBase, 'win32'),
        `assertSafeBaseDir(${JSON.stringify(badWinBase)}, 'win32') should throw`,
      ).toThrow(/Invalid baseDir/i);
    }

    expect(() => assertSafeBaseDir('C:\\repo\\ashtide', 'win32')).not.toThrow();
    expect(() => assertSafeBaseDir('/builds/org:ashtide', 'linux')).not.toThrow();
    expect(() => assertSafeBaseDir('/tmp/aux', 'linux')).not.toThrow();
    expect(() => assertSafeBaseDir('/builds/org:ashtide', 'darwin')).not.toThrow();
  });

  it('[R191-3] validateChromePath, resolveChromeExecutable, verifyReleaseArtifact, parseVerifyCliArgs & parseReleaseCliArgs reject NTFS ADS and Windows reserved device segments', async () => {
    const hazardousChromePaths = [
      'chrome.exe::$DATA',
      'C:\\chrome.exe::$DATA',
      'CON',
      'COM\u00b9',
      'sub/LPT\u00b2/chrome',
    ] as const;

    for (const badChrome of hazardousChromePaths) {
      expect(
        () => validateChromePath(badChrome, 'chromePath', undefined, 'win32'),
        `validateChromePath(${badChrome}, win32) should throw`,
      ).toThrow(/Invalid chromePath/i);
      expect(
        () => validateChromePath(badChrome, 'chromePath', undefined, 'linux'),
        `validateChromePath(${badChrome}, linux) should throw`,
      ).toThrow(/Invalid chromePath/i);
      expect(
        () => parseVerifyCliArgs([`--chrome-path=${badChrome}`]),
        `parseVerifyCliArgs(${badChrome}) should throw`,
      ).toThrow(/Invalid chromePath/i);
      expect(
        () => parseReleaseCliArgs([`--chrome-path=${badChrome}`]),
        `parseReleaseCliArgs(${badChrome}) should throw`,
      ).toThrow(/Invalid chromePath/i);
      await expect(
        verifyReleaseArtifact({
          dirPath: 'dist',
          chromePath: badChrome,
          skipBrowser: true,
        }),
        `verifyReleaseArtifact(${badChrome}) should reject`,
      ).rejects.toThrow(/Invalid chromePath/i);
    }

    // resolveChromeExecutable (explicit & CHROME_PATH)
    const origChromeEnv = process.env.CHROME_PATH;
    try {
      for (const badChrome of hazardousChromePaths) {
        expect(
          () => resolveChromeExecutable(badChrome),
          `resolveChromeExecutable(${badChrome}) should throw`,
        ).toThrow(/Invalid chromePath/i);
        process.env.CHROME_PATH = badChrome;
        expect(
          () => resolveChromeExecutable(),
          `resolveChromeExecutable(CHROME_PATH=${badChrome}) should throw`,
        ).toThrow(/Invalid CHROME_PATH/i);
      }
    } finally {
      if (origChromeEnv === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = origChromeEnv;
    }

    // runReleasePipeline rejects hazardous chromePath before running builds
    await withTempDirAsync('ashtide-r191-3-cli-', async (fixtureRoot) => {
      const baseArgs = parseReleaseCliArgs(['--skip-checks', '--no-repro', '--smoke']);
      for (const badChrome of hazardousChromePaths) {
        await expect(
          runReleasePipeline(fixtureRoot, { ...baseArgs, chromePath: badChrome }),
          `runReleasePipeline(${badChrome}) should reject`,
        ).rejects.toThrow(/Invalid chromePath/i);
      }
    });

    // Valid Chrome paths succeed on their respective platforms (and POSIX colon baseDir forwarding works)
    expect(
      validateChromePath(
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'chromePath',
        undefined,
        'win32',
      ),
    ).toBe('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
    expect(validateChromePath('/usr/bin/chromium', 'chromePath', undefined, 'linux')).toBe(
      '/usr/bin/chromium',
    );
    const colonBaseChrome = '/builds/org:ashtide/bin/chromium';
    expect(
      validateChromePath(colonBaseChrome, 'chromePath', '/builds/org:ashtide', 'linux'),
    ).toBe(colonBaseChrome);
    expect(assertSafeBaseDir('/builds/org:ashtide', 'linux')).toBe('/builds/org:ashtide');

    const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    try {
      const colonBase = resolve('/builds/org:ashtide');
      const okMissing = await verifyReleaseArtifact({
        dirPath: resolve(colonBase, 'dist'),
        baseDir: colonBase,
        chromePath: resolve(colonBase, 'bin/chromium'),
        skipBrowser: true,
      });
      expect(okMissing.ok).toBe(false);
      expect(okMissing.errors[0]).toMatch(/Release package directory not found/i);

      // [R191-R5-2] Cross-OS win32 resolution under non-win32 host must NOT prepend POSIX cwd to C:\ paths,
      // and normKey must honor explicit platform='win32' (case-insensitive) even when process.platform==='linux'
      expect(assertSafeBaseDir('C:\\repo\\ashtide', 'win32')).toBe('C:\\repo\\ashtide');
      expect(
        validateChromePath(
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'chromePath',
          undefined,
          'win32',
        ),
      ).toBe('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
      expect(
        validateChromePath(
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'chromePath',
          'C:\\repo\\ashtide',
          'win32',
        ),
      ).toBe('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
      expect(() =>
        assertSafeChangelogWritePath('C:\\repo\\ASHTIDE', 'C:\\repo\\ashtide', 'win32'),
      ).toThrow(/path must refer to a file, not a directory/i);
      // [R211-1 & R211-4] Positive cross-OS win32 write path under mocked Linux must return cleanly without host FS probe
      expect(
        assertSafeChangelogWritePath('C:\\repo\\ashtide\\notes.md', 'C:\\repo\\ashtide', 'win32'),
      ).toBe('C:\\repo\\ashtide\\notes.md');

      // [R191-R5-4] validateChromePath rejects invalid baseDir via assertSafeBaseDir
      for (const badBase of ['', '   ', '\\\\?\\C:\\evil', 'C:rel', '/tmp/\nevil', null] as const) {
        expect(
          () => validateChromePath('/usr/bin/chromium', 'chromePath', badBase as string, 'linux'),
          `validateChromePath should reject invalid baseDir=${JSON.stringify(badBase)}`,
        ).toThrow(/Invalid baseDir/i);
      }
      for (const badWinBase of ['C:\\repo\\CON', 'C:\\repo\\foo::$DATA', '/builds/org:ashtide'] as const) {
        expect(
          () =>
            validateChromePath(
              'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
              'chromePath',
              badWinBase,
              'win32',
            ),
          `validateChromePath(win32) should reject invalid baseDir=${JSON.stringify(badWinBase)}`,
        ).toThrow(/Invalid baseDir/i);
      }

      // [R191-R5-3] runVerifyCli & runReleaseCli forward projectRoot into parse*CliArgs so POSIX
      // colon workspaces (projectRoot !== process.cwd()) accept in-workspace --chrome-path while blocking hazardous leaves
      const colonChrome = resolve(colonBase, 'bin/chromium');
      const badLeafChrome = resolve(colonBase, 'CON');
      const capturedLogs: string[] = [];
      const origLog = console.log;
      console.log = (...a: unknown[]) => {
        capturedLogs.push(a.map(String).join(' '));
      };
      try {
        capturedLogs.length = 0;
        const verifyExitOkChrome = await runVerifyCli(
          ['--dir=dist', `--chrome-path=${colonChrome}`, '--skip-browser', '--json'],
          colonBase,
        );
        expect(verifyExitOkChrome).toBe(1);
        const verifyPayloadOk = JSON.parse(capturedLogs.join('\n')) as { ok: boolean; errors: string[] };
        expect(verifyPayloadOk.errors[0]).toMatch(/Release package directory not found/i);

        capturedLogs.length = 0;
        const verifyExitBadChrome = await runVerifyCli(
          ['--dir=dist', `--chrome-path=${badLeafChrome}`, '--skip-browser', '--json'],
          colonBase,
        );
        expect(verifyExitBadChrome).toBe(1);
        const verifyPayloadBad = JSON.parse(capturedLogs.join('\n')) as { ok: boolean; errors: string[] };
        expect(verifyPayloadBad.errors[0]).toMatch(/Invalid chromePath/i);

        capturedLogs.length = 0;
        const relExitOkChrome = await runReleaseCli(
          [
            '--skip-checks',
            '--no-repro',
            '--smoke',
            '--dist-dir=CON',
            `--chrome-path=${colonChrome}`,
            '--json',
          ],
          colonBase,
        );
        expect(relExitOkChrome).toBe(1);
        const relPayloadOk = JSON.parse(capturedLogs.join('\n')) as { ok: boolean; errors: string[] };
        expect(relPayloadOk.errors[0]).not.toMatch(/Invalid chromePath/i);
        expect(relPayloadOk.errors[0]).toMatch(/Build verification failed|reserved device/i);

        capturedLogs.length = 0;
        const relExitBadChrome = await runReleaseCli(
          ['--skip-checks', '--no-repro', '--smoke', `--chrome-path=${badLeafChrome}`, '--json'],
          colonBase,
        );
        expect(relExitBadChrome).toBe(1);
        const relPayloadBad = JSON.parse(capturedLogs.join('\n')) as { ok: boolean; errors: string[] };
        expect(relPayloadBad.errors[0]).toMatch(/Invalid chromePath/i);
      } finally {
        console.log = origLog;
      }
    } finally {
      if (origPlatformDesc !== undefined) {
        Object.defineProperty(process, 'platform', origPlatformDesc);
      }
    }
  });

  it('[R209-1 P1] assembleReleasePackage validates projectRoot with assertSafeBaseDir before resolve()', () => {
    expect(() => assembleReleasePackage('', { distDir: 'src' })).toThrow(
      /Invalid baseDir.*non-empty/i,
    );
    expect(() =>
      assembleReleasePackage('   ', { distDir: 'nonexistent-r209-dist' }),
    ).toThrow(/Invalid baseDir.*non-empty/i);
    expect(() =>
      assembleReleasePackage('C:repo-nonexistent-r209', { distDir: 'nonexistent-r209-dist' }),
    ).toThrow(/Invalid baseDir.*drive-relative/i);
  });

  it('[R211-1, R211-2 & R211-4] assertSafeChangelogWritePath skips host FS on foreign platform, and verifyReleaseArtifact/findLatestReleaseZip refuse symlinked ZIPs and directories', async () => {
    // 1. [R211-1] Positive foreign-platform POSIX path containing ':' AND a POSIX path overlapping a real host file
    //    on Windows host MUST succeed purely via POSIX lexical semantics without touching the host FS
    expect(
      assertSafeChangelogWritePath('/builds/org:ashtide/notes.md', '/builds/org:ashtide', 'linux'),
    ).toBe('/builds/org:ashtide/notes.md');
    if (process.platform === 'win32') {
      const posixLikeRepo = `/${process.cwd().replace(/^[A-Za-z]:[\\/]+/, '').replace(/\\/g, '/')}`;
      expect(
        assertSafeChangelogWritePath(`${posixLikeRepo}/package.json/notes.md`, posixLikeRepo, 'linux'),
      ).toBe(`${posixLikeRepo}/package.json/notes.md`);
    }

    await withTempDirAsync('ashtide-r211-2-verify-symlink-', async (tmpDir) => {
      const repoDir = join(tmpDir, 'repo');
      const distDir = join(repoDir, 'dist');
      const releaseDir = join(repoDir, 'release');
      mkdirSync(join(distDir, 'assets'), { recursive: true });
      writeFileSync(join(repoDir, 'package.json'), JSON.stringify({ name: 'ashtide', version: '0.1.0' }));
      const identity = resolveBuildIdentity(repoDir, { env: { SOURCE_DATE_EPOCH: '1740000000' } });
      const html = [
        '<!doctype html><html><head>',
        `<meta name="ashtide-version" content="${identity.versionTag}">`,
        `<meta name="ashtide-commit" content="${identity.git.shortSha}">`,
        `<meta name="ashtide-build-epoch" content="${identity.buildDateIso}">`,
        '<script type="module" src="./assets/index-r211.js"></script>',
        '</head><body><div id="app"></div></body></html>',
      ].join('');
      writeFileSync(join(distDir, 'index.html'), html, 'utf8');
      writeFileSync(join(distDir, 'assets', 'index-r211.js'), 'console.log("r211");\n', 'utf8');

      const pkg = assembleReleasePackage(repoDir, { distDir, releaseDir, identity });

      // 2. [R211-2] Symlinked/junctioned releaseDir MUST return null in findLatestReleaseZip
      const linkReleaseDir = join(tmpDir, 'linked-release');
      symlinkSync(releaseDir, linkReleaseDir, process.platform === 'win32' ? 'junction' : 'dir');
      expect(findLatestReleaseZip(linkReleaseDir)).toBeNull();

      // 3. [R211-2] Symlinked/junctioned package dirPath MUST be refused BEFORE touching buildInfo/HTML/browser
      const linkStageDir = join(tmpDir, 'linked-stage');
      symlinkSync(pkg.stageDir, linkStageDir, process.platform === 'win32' ? 'junction' : 'dir');
      const linkedDirReport = await verifyReleaseArtifact({
        dirPath: linkStageDir,
        skipBrowser: false,
      });
      expect(linkedDirReport.ok).toBe(false);
      expect(linkedDirReport.buildInfo).toBeNull();
      expect(linkedDirReport.browserRoutes).toEqual([]);
      expect(linkedDirReport.errors.some((e) => /symbolic link/i.test(e))).toBe(true);

      // 4. [R211-2] Symlinked ZIP archive MUST be refused (when OS allows file symlinks)
      const linkZipPath = join(tmpDir, 'linked-playable.zip');
      let createdFileLink = false;
      try {
        symlinkSync(pkg.zipPath, linkZipPath, 'file');
        createdFileLink = true;
      } catch {
        createdFileLink = false;
      }
      if (createdFileLink) {
        const linkedZipReport = await verifyReleaseArtifact({
          zipPath: linkZipPath,
          skipBrowser: true,
        });
        expect(linkedZipReport.ok).toBe(false);
        expect(linkedZipReport.buildInfo).toBeNull();
        expect(linkedZipReport.errors.some((e) => /symbolic link/i.test(e))).toBe(true);
      }
    });
  });

  it('[R221-3 P1] resolveForPathPlatform/relativeForPathPlatform preserve POSIX absolute targets on Windows host when baseDir is omitted', () => {
    expect(resolveForPathPlatform('linux', 'D:\\repo', '/tmp/notes.md')).toBe('/tmp/notes.md');
    expect(resolveForPathPlatform('linux', 'D:\\repo', '//tmp/notes.md')).toBe('/tmp/notes.md');
    expect(resolveForPathPlatform('linux', 'D:\\repo', '/tmp', 'sub/notes.md')).toBe(
      '/tmp/sub/notes.md',
    );
    expect(relativeForPathPlatform('linux', 'D:\\repo', '/tmp/notes.md')).toBe('/tmp/notes.md');
    expect(assertSafeChangelogWritePath('/tmp/notes.md', undefined, 'linux')).toBe('/tmp/notes.md');
    expect(assertSafeChangelogWritePath('//tmp/notes.md', undefined, 'linux')).toBe('/tmp/notes.md');
    expect(validateChromePath('/usr/bin/chromium', 'chromePath', undefined, 'linux')).toBe(
      '/usr/bin/chromium',
    );

    // Hazardous colons & Windows reserved device names remain blocked on POSIX target
    expect(() => assertSafeChangelogWritePath('/tmp/bad:ads.md', undefined, 'linux')).toThrow(
      /colons/i,
    );
    expect(() => assertSafeChangelogWritePath('/tmp/CON.md', undefined, 'linux')).toThrow(
      /reserved device/i,
    );
    expect(() => validateChromePath('/usr/bin/CON', 'chromePath', undefined, 'linux')).toThrow(
      /reserved device/i,
    );
  });

  it('[R221-4 P1] extractZipSafe refuses symlink/junction and non-directory ancestors under destDir', () => {
    withTempDir('ashtide-r221-4-zip-ancestor-', (tmpDir) => {
      const baseDir = join(tmpDir, 'base');
      const outsideVictim = join(tmpDir, 'outside-victim');
      const outsideExistingSub = join(outsideVictim, 'existing-sub');
      mkdirSync(baseDir, { recursive: true });
      mkdirSync(outsideExistingSub, { recursive: true });

      const linkDir = join(baseDir, 'link');
      symlinkSync(outsideVictim, linkDir, process.platform === 'win32' ? 'junction' : 'dir');

      const plainFile = join(baseDir, 'plain-file');
      writeFileSync(plainFile, 'not a dir', 'utf8');

      const validZip = createDeterministicZip(
        [{ path: 'index.html', data: TEXT_ENCODER.encode('<html>ok</html>') }],
        { mtimeEpochSec: 1_740_000_000 },
      );

      // 1. Non-existent leaf under symlink/junction ancestor must fail and NEVER create outside directory
      expect(() => extractZipSafe(validZip, 'link/unpacked', { baseDir })).toThrow(
        /symbolic link/i,
      );
      expect(existsSync(join(outsideVictim, 'unpacked'))).toBe(false);

      // 2. Existing leaf directory under symlink/junction ancestor must also fail without writing outside
      expect(() => extractZipSafe(validZip, 'link/existing-sub', { baseDir })).toThrow(
        /symbolic link/i,
      );
      expect(existsSync(join(outsideExistingSub, 'index.html'))).toBe(false);

      // 3. Regular file ancestor must fail cleanly
      expect(() => extractZipSafe(validZip, 'plain-file/unpacked', { baseDir })).toThrow(
        /non-directory/i,
      );
    });
  });

  it('[R225-1, R225-2 & R225-5] POSIX backslash bypass blocked, symmetric (posixFrom, winTo) isolated from host CWD drive, and verify.ts uses Buffer.compare for sidecar parity', async () => {
    // [R225-1 P1] On POSIX, backslash is a literal filename character (not a separator)
    expect(
      stripSharedBasePrefix(
        '/builds/org:ashtide',
        '/builds/org:ashtide\\sub/../out.md',
        'linux',
      ),
    ).toBe('org:ashtide\\sub/../out.md');
    expect(
      inspectPathColonAndReservedDevice(
        '/builds/org:ashtide\\sub/../out.md',
        '/builds/out.md',
        '/builds/org:ashtide',
        'linux',
      ),
    ).toBe('raw-colon');
    expect(() =>
      assertSafeChangelogWritePath(
        '/builds/org:ashtide\\sub/../out.md',
        '/builds/org:ashtide',
        'linux',
      ),
    ).toThrow(/colons/i);
    expect(() =>
      assertSafeChangelogWritePath('/tmp/aux\\sub/../out.md', '/tmp/aux', 'linux'),
    ).toThrow(/reserved device/i);

    // [R225-2 P1] Symmetric (posixFrom, winTo) must NEVER rebase posixFrom onto Windows host CWD drive
    expect(
      relativeForPathPlatform('linux', '/learn-data', 'D:\\learn-data\\ashtide-rel'),
    ).toBe('D:\\learn-data\\ashtide-rel');
    if (process.platform === 'win32') {
      const firstSeg = process
        .cwd()
        .replace(/^[A-Za-z]:[\\/]+/, '')
        .split(/[\\/]+/)[0];
      if (firstSeg && firstSeg.length > 0) {
        const posixAncestorLookalike = `/${firstSeg}`;
        expect(
          relativeForPathPlatform('linux', posixAncestorLookalike, process.cwd()),
        ).toBe(process.cwd());
        expect(resolveOutDirSafe('myproj', posixAncestorLookalike, 'linux')).toBe(
          posixAncestorLookalike,
        );
      }
    }

    // [R225-5 P2] verify.ts uses native Buffer.compare when validating precompressed sidecar payload parity
    const compareSpy = vi.spyOn(NodeBuffer, 'compare');
    try {
      await withTempDirAsync('ashtide-r225-5-sidecar-compare-', async (tmpDir) => {
        const raw = 'console.log("r225-sidecar-buffer-compare");\n'.repeat(64);
        const jsPath = join(tmpDir, 'app.js');
        writeFileSync(jsPath, raw, 'utf8');
        const { gzipSync } = await import('node:zlib');
        writeFileSync(`${jsPath}.gz`, gzipSync(raw));
        const server = await startStaticReleaseServer(tmpDir, 0, '/ashtide-playtest/', {
          enableGzip: true,
        });
        try {
          const res = await fetch(`http://127.0.0.1:${server.port}/app.js`, {
            headers: { 'Accept-Encoding': 'gzip' },
          });
          expect(res.status).toBe(200);
          expect(await res.text()).toBe(raw);
          expect(compareSpy).toHaveBeenCalled();
        } finally {
          await server.close();
        }
      });
    } finally {
      compareSpy.mockRestore();
    }
  });

  it('[R230-3 P1] non-win32 target rejects Windows drive-colon paths even when rawPath shares Windows host resolvedBase', () => {
    expect(
      inspectPathColonAndReservedDevice(
        'D:\\work\\sub\\dist',
        'D:\\work\\sub\\dist',
        'D:\\work\\sub',
        'linux',
      ),
    ).toBe('raw-colon');
    if (process.platform === 'win32') {
      const winDriveChild = join(process.cwd(), 'chrome.exe');
      expect(() => validateChromePath(winDriveChild, 'chromePath', undefined, 'linux')).toThrow(
        /raw-colon|colon/i,
      );
      expect(() =>
        assertSafeChangelogWritePath(join(process.cwd(), 'out.md'), undefined, 'linux'),
      ).toThrow(/colons/i);
    }
  });
});
