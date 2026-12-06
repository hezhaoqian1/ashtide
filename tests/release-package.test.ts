import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyCommit,
  parseChangelogCliArgs,
  parseGitLogOutput,
  readGitCommits,
  renderChangelogMarkdown,
  renderReleaseNotesMarkdown,
  validateGitRef,
} from '../tools/release/changelog.ts';
import {
  discoverReleaseGateTestFiles,
  parseReleaseCliArgs,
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
} from '../tools/release/package.ts';
import { resolveBuildIdentity } from '../tools/release/version.ts';
import {
  normalizeVerifySubpath,
  parseVerifyCliArgs,
  resolveStaticRequestFile,
  startStaticReleaseServer,
  verifyReleaseArtifact,
} from '../tools/release/verify.ts';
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
  });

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
      smoke: false,
      port: 16819,
      subpath: '/ashtide-playtest/',
    });
    expect(
      parseReleaseCliArgs(['--tag=v0.2.0', '--smoke', '--port=16819', '--out-dir=release-tmp']),
    ).toMatchObject({
      tag: 'v0.2.0',
      smoke: true,
      port: 16819,
      releaseDir: 'release-tmp',
    });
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

    const gateTests = discoverReleaseGateTestFiles(CONFIG_ROOT);
    expect(gateTests).toContain('tests/determinism.test.ts');
    expect(gateTests).toContain('tests/architecture.test.ts');
    expect(gateTests).toContain('tests/release-build.test.ts');
    expect(gateTests).toContain('tests/release-package.test.ts');
  });
});
