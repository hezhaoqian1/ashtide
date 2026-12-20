import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BUNDLE_BUDGET_LIMITS,
  DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES,
  evaluateBundleBudget,
  formatBundleBudgetReport,
  normalizeArtifactGroupKey,
  parseBudgetCliArgs,
  readBaselineBuildInfo,
  resolveBundleBudgetLimits,
  runBudgetCli,
  type BundleBudgetReport,
} from '../tools/release/budget.ts';
import type { ArtifactEntry } from '../tools/release/repro.ts';
import { CONFIG_ROOT } from '../vite.config.ts';

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

function makeHealthyInventory(): ArtifactEntry[] {
  return [
    {
      relativePath: 'assets/game-audio-ltMDzKyy.js',
      bytes: 179_930,
      gzipBytes: 45_140,
      sha256: '6'.repeat(64),
    },
    {
      relativePath: 'assets/game-data-BG6R_leg.js',
      bytes: 193_300,
      gzipBytes: 61_220,
      sha256: '7'.repeat(64),
    },
    {
      relativePath: 'assets/game-render-BhuGA3tO.js',
      bytes: 536_530,
      gzipBytes: 157_870,
      sha256: '1'.repeat(64),
    },
    {
      relativePath: 'assets/game-sim-Cf88-aM6.js',
      bytes: 408_197,
      gzipBytes: 119_970,
      sha256: '2'.repeat(64),
    },
    {
      relativePath: 'assets/game-ui-Or8icA4h.js',
      bytes: 122_950,
      gzipBytes: 38_390,
      sha256: '8'.repeat(64),
    },
    {
      relativePath: 'assets/index-C58RBvYJ.js',
      bytes: 723_074,
      gzipBytes: 185_940,
      sha256: '3'.repeat(64),
    },
    {
      relativePath: 'assets/phaser-engine-DFkXgknv.js',
      bytes: 248_988,
      gzipBytes: 67_308,
      sha256: '4'.repeat(64),
    },
    {
      relativePath: 'index.html',
      bytes: 8_425,
      gzipBytes: 3_470,
      sha256: '5'.repeat(64),
    },
  ];
}

function writeHealthyDiskDist(distDir: string): void {
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><html></html>', 'utf8');
  writeFileSync(join(distDir, 'assets', 'index-Ab12Cd34.js'), 'export const a = 1;\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'phaser-engine-Ef56Gh78.js'), 'export const b = 2;\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'game-sim-Ij90Kl12.js'), 'export const c = 3;\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'game-data-Qr12St34.js'), 'export const e = 5;\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'game-audio-Uv56Wx78.js'), 'export const f = 6;\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'game-render-Mn34Op56.js'), 'export const d = 4;\n', 'utf8');
  writeFileSync(join(distDir, 'assets', 'game-ui-Yz90Ab12.js'), 'export const g = 7;\n', 'utf8');
}

describe('tools/release/budget.ts bundle size budget & baseline diff guard (R4.4)', () => {
  it('normalizes 8-char Vite/Rolldown hashes (including base64url "-") without corrupting unhashed hyphenated filenames', () => {
    expect(normalizeArtifactGroupKey('assets/phaser-engine-CzPOGjZb.js')).toBe(
      'assets/phaser-engine-*.js',
    );
    expect(normalizeArtifactGroupKey('assets\\game-sim-DDOwuo0m.js')).toBe(
      'assets/game-sim-*.js',
    );
    expect(normalizeArtifactGroupKey('assets/style-Ab12Cd34.css')).toBe('assets/style-*.css');
    expect(normalizeArtifactGroupKey('assets/index-12345678.JS')).toBe('assets/index-*.js');
    // Finding #4: base64url "-" inside the 8-char hash must NOT be mis-split
    expect(normalizeArtifactGroupKey('assets/index-A-7xK9mP.js')).toBe('assets/index-*.js');
    expect(normalizeArtifactGroupKey('assets/phaser-engine--7xK9mPq.js')).toBe(
      'assets/phaser-engine-*.js',
    );
    // Unhashed hyphenated filenames (including multi-hyphen 8-char lowercase words) must remain untouched
    expect(normalizeArtifactGroupKey('assets/phaser-engine.js')).toBe('assets/phaser-engine.js');
    expect(normalizeArtifactGroupKey('assets/game-render.js')).toBe('assets/game-render.js');
    expect(normalizeArtifactGroupKey('assets/foo-renderer.js')).toBe('assets/foo-renderer.js');
    expect(normalizeArtifactGroupKey('assets/ui-top-menu.js')).toBe('assets/ui-top-menu.js');
    expect(normalizeArtifactGroupKey('assets/game-sub-view.js')).toBe('assets/game-sub-view.js');
    expect(normalizeArtifactGroupKey('index.html')).toBe('index.html');
    expect(normalizeArtifactGroupKey('assets/unhashed.js')).toBe('assets/unhashed.js');
  });

  it('validates budget limit overrides strictly with exact default preservation', () => {
    expect(resolveBundleBudgetLimits()).toEqual(DEFAULT_BUNDLE_BUDGET_LIMITS);
    expect(
      resolveBundleBudgetLimits({ maxTotalRawBytes: 2_000_000, maxZipBytes: 600_000 }),
    ).toEqual({
      ...DEFAULT_BUNDLE_BUDGET_LIMITS,
      maxTotalRawBytes: 2_000_000,
      maxZipBytes: 600_000,
    });
    expect(() => resolveBundleBudgetLimits({ maxTotalRawBytes: 0 })).toThrow(/Invalid budget limit/);
    expect(() => resolveBundleBudgetLimits({ maxTotalGzipBytes: -1 })).toThrow(/Invalid budget limit/);
    expect(() => resolveBundleBudgetLimits({ maxSingleJsChunkBytes: 12.5 })).toThrow(/Invalid budget limit/);
    expect(() =>
      resolveBundleBudgetLimits({ maxZipBytes: Number.MAX_SAFE_INTEGER + 1 }),
    ).toThrow(/Invalid budget limit/);
    expect(() => resolveBundleBudgetLimits({ requiredChunkPrefixes: [''] })).toThrow(
      /requiredChunkPrefixes/,
    );
  });

  it('passes healthy 7-chunk inventory + ZIP with accurate non-contradictory PASS details', () => {
    withTempDir('ashtide-budget-pass-', (rootDir) => {
      const report = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: makeHealthyInventory(),
        zipBytes: 726_728,
      });

      expect(report.ok).toBe(true);
      expect(report.violations).toEqual([]);
      expect(report.totalFiles).toBe(8);
      expect(report.totalRawBytes).toBe(2_421_394);
      expect(report.totalGzipBytes).toBe(679_308);
      expect(report.zipBytes).toBe(726_728);
      expect(report.largestJsChunk?.path).toBe('assets/index-C58RBvYJ.js');
      expect(report.phaserChunk).toEqual({
        path: 'assets/phaser-engine-DFkXgknv.js',
        bytes: 248_988,
        gzipBytes: 67_308,
        chunkCount: 1,
      });
      expect(report.indexHtmlBytes).toBe(8_425);

      // Finding #5: every passing check MUST have positive headroom detail (never "exceeds", "Missing", or "+-")
      expect(report.checks.length).toBe(7);
      for (const check of report.checks) {
        expect(check.ok).toBe(true);
        expect(check.detail).not.toMatch(/exceeds|Missing|\+-/);
      }

      const formatted = formatBundleBudgetReport(report);
      expect(formatted).toContain('[Ashtide Bundle Budget] PASS');
      expect(formatted).not.toContain('Violations');
    });
  });

  it('catches full Phaser regression, non-JS decoys, split Phaser chunks, nested oversized JS chunks, and oversized ZIP', () => {
    withTempDir('ashtide-budget-fail-', (rootDir) => {
      // 1. Stock full Phaser regression + missing game-render + bloated HTML + oversized ZIP
      const regressedInventory: ArtifactEntry[] = [
        {
          relativePath: 'assets/phaser-engine-FULL1234.js',
          bytes: 1_194_290,
          gzipBytes: 318_370,
          sha256: 'a'.repeat(64),
        },
        {
          relativePath: 'assets/game-sim-Cf88-aM6.js',
          bytes: 1_100_000,
          gzipBytes: 310_000,
          sha256: 'b'.repeat(64),
        },
        {
          relativePath: 'assets/index-C58RBvYJ.js',
          bytes: 1_150_000,
          gzipBytes: 320_000,
          sha256: 'c'.repeat(64),
        },
        {
          relativePath: 'index.html',
          bytes: 30_000,
          gzipBytes: 9_000,
          sha256: 'd'.repeat(64),
        },
      ];

      const report = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: regressedInventory,
        zipBytes: 1_020_000,
      });

      expect(report.ok).toBe(false);
      expect(report.violations.some((v) => v.includes('total raw size'))).toBe(true);
      expect(report.violations.some((v) => v.includes('total gzip size'))).toBe(true);
      expect(report.violations.some((v) => v.includes('Largest JS chunk'))).toBe(true);
      expect(report.violations.some((v) => v.includes('Phaser engine chunk'))).toBe(true);
      expect(report.violations.some((v) => v.includes('index.html'))).toBe(true);
      expect(report.violations.some((v) => v.includes('assets/game-render-'))).toBe(true);
      expect(report.violations.some((v) => v.includes('assets/game-audio-'))).toBe(true);
      expect(report.violations.some((v) => v.includes('assets/game-data-'))).toBe(true);
      expect(report.violations.some((v) => v.includes('assets/game-ui-'))).toBe(true);
      expect(report.violations.some((v) => v.includes('Playable ZIP archive'))).toBe(true);

      const formatted = formatBundleBudgetReport(report);
      expect(formatted).toContain('[Ashtide Bundle Budget] FAIL');
      expect(formatted).toContain('Violations (7)');

      // 1b. [Audit R130 #3 + Round-4K-5] Exact 247 KiB phaser-engine boundary (PASS at 247 KiB, FAIL at 247 KiB + 1 B) + regressing to Round-4K-4D (~264 KB) or any prior round must fail the tightened 247 KiB guardrail
      expect(DEFAULT_BUNDLE_BUDGET_LIMITS.maxPhaserChunkBytes).toBe(247 * 1024);
      const exactBoundaryPassInv = makeHealthyInventory().map((e) =>
        e.relativePath.startsWith('assets/phaser-engine-')
          ? { ...e, bytes: 247 * 1024, gzipBytes: 68_000 }
          : e,
      );
      expect(
        evaluateBundleBudget({
          distDir: join(rootDir, 'dist'),
          inventory: exactBoundaryPassInv,
        }).ok,
      ).toBe(true);
      const exactBoundaryFailInv = makeHealthyInventory().map((e) =>
        e.relativePath.startsWith('assets/phaser-engine-')
          ? { ...e, bytes: 247 * 1024 + 1, gzipBytes: 68_000 }
          : e,
      );
      const exactBoundaryFailReport = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: exactBoundaryFailInv,
      });
      expect(exactBoundaryFailReport.ok).toBe(false);
      expect(
        exactBoundaryFailReport.violations.some((v) => v.includes('Phaser engine chunk')),
      ).toBe(true);

      for (const [label, bytes, gzipBytes] of [
        ['Round-4K-4D', 263_893, 69_593],
        ['Round-4K-4C+R124', 268_390, 70_437],
        ['Round-4K-4B', 272_422, 71_553],
        ['Round-4K-4A', 278_371, 73_780],
        ['Round-4K-3', 277_738, 73_414],
        ['Round-4K-2', 289_278, 76_197],
        ['Round-4K-1', 290_255, 76_480],
        ['Round-4J-1', 297_420, 78_389],
        ['Round-4I', 298_327, 78_827],
        ['Round-4H', 301_987, 79_416],
        ['Round-4G', 305_018, 80_486],
        ['Round-4F', 309_869, 81_899],
        ['Round-4E', 316_748, 83_901],
        ['Round-4D', 333_390, 88_396],
        ['Round-4C', 340_566, 90_179],
        ['Round-4B', 348_442, 92_119],
        ['Round-4A-Batch2', 355_219, 93_360],
        ['Round-4A-Batch1', 372_476, 98_400],
        ['Round-3', 394_093, 105_993],
        ['Round-2', 455_530, 121_500],
        ['Round-1', 527_506, 138_970],
      ] as const) {
        const regressedPhaserInv = makeHealthyInventory().map((e) =>
          e.relativePath.startsWith('assets/phaser-engine-')
            ? { ...e, bytes, gzipBytes }
            : e,
        );
        const regressedPhaserReport = evaluateBundleBudget({
          distDir: join(rootDir, 'dist'),
          inventory: regressedPhaserInv,
        });
        expect(regressedPhaserReport.ok, `expected ${label} regression (${bytes} B) to fail`).toBe(false);
        expect(
          regressedPhaserReport.violations.some((v) => v.includes('Phaser engine chunk')),
        ).toBe(true);
      }

      // 1c. [Audit R84 P2 #6] Tightened 12 KiB index.html ceiling catches unminified/bloated HTML (~13 KiB)
      expect(DEFAULT_BUNDLE_BUDGET_LIMITS.maxIndexHtmlBytes).toBe(12 * 1024);
      const bloatedHtmlInv = makeHealthyInventory().map((e) =>
        e.relativePath === 'index.html' ? { ...e, bytes: 13 * 1024, gzipBytes: 5_000 } : e,
      );
      const bloatedHtmlReport = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: bloatedHtmlInv,
      });
      expect(bloatedHtmlReport.ok).toBe(false);
      expect(bloatedHtmlReport.violations.some((v) => v.includes('index.html'))).toBe(true);

      // 1d. Full-roster calibration: ~3.15 MB raw / ~870 KB gzip / 920 KiB zip passes when all per-chunk caps hold,
      //     while an isolated otherwise-healthy 7-chunk build exceeding 3.45 MB raw / 940 KB gzip / 960 KiB zip fails cleanly
      expect(DEFAULT_BUNDLE_BUDGET_LIMITS.maxTotalRawBytes).toBe(3_450_000);
      expect(DEFAULT_BUNDLE_BUDGET_LIMITS.maxTotalGzipBytes).toBe(940_000);
      expect(DEFAULT_BUNDLE_BUDGET_LIMITS.maxZipBytes).toBe(960 * 1024);
      expect(DEFAULT_BUNDLE_BUDGET_LIMITS.maxSingleJsChunkBytes).toBe(1_024 * 1024);
      expect(DEFAULT_BUNDLE_BUDGET_LIMITS.maxPhaserChunkBytes).toBe(247 * 1024);
      const fullRosterInv = makeHealthyInventory().map((e) => {
        if (e.relativePath.startsWith('assets/index-')) return { ...e, bytes: 950_000, gzipBytes: 242_000 };
        if (e.relativePath.startsWith('assets/game-render-')) return { ...e, bytes: 720_000, gzipBytes: 210_000 };
        if (e.relativePath.startsWith('assets/game-sim-')) return { ...e, bytes: 670_000, gzipBytes: 190_000 };
        return e;
      });
      const fullRosterPass = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: fullRosterInv,
        zipBytes: 920 * 1024,
      });
      expect(fullRosterPass.ok).toBe(true);
      expect(fullRosterPass.totalRawBytes).toBeGreaterThan(3_080_000);
      expect(fullRosterPass.totalRawBytes).toBeLessThan(3_450_000);
      expect(fullRosterPass.totalGzipBytes).toBeGreaterThan(855_000);
      expect(fullRosterPass.totalGzipBytes).toBeLessThan(940_000);
      expect(fullRosterPass.zipBytes).toBeGreaterThan(880 * 1024);
      expect(fullRosterPass.zipBytes).toBeLessThan(960 * 1024);

      const fullRosterOverInv = makeHealthyInventory().map((e) => {
        if (e.relativePath.startsWith('assets/index-')) return { ...e, bytes: 1_020_000, gzipBytes: 265_000 };
        if (e.relativePath.startsWith('assets/game-render-')) return { ...e, bytes: 960_000, gzipBytes: 260_000 };
        if (e.relativePath.startsWith('assets/game-sim-')) return { ...e, bytes: 780_000, gzipBytes: 215_000 };
        return e;
      });
      const fullRosterOverBudget = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: fullRosterOverInv,
        zipBytes: 960 * 1024 + 1,
      });
      expect(fullRosterOverBudget.ok).toBe(false);
      expect(fullRosterOverBudget.totalRawBytes).toBeGreaterThan(3_450_000);
      expect(fullRosterOverBudget.totalGzipBytes).toBeGreaterThan(940_000);
      expect(fullRosterOverBudget.largestJsChunk?.bytes).toBeLessThanOrEqual(1_024 * 1024);
      expect(fullRosterOverBudget.violations).toHaveLength(3);
      expect(fullRosterOverBudget.violations.some((v) => v.includes('total raw size'))).toBe(true);
      expect(fullRosterOverBudget.violations.some((v) => v.includes('total gzip size'))).toBe(true);
      expect(fullRosterOverBudget.violations.some((v) => v.includes('Playable ZIP archive'))).toBe(true);

      // 2. [Finding #2a & P3] Non-JS decoy (.js.map) and empty-hash (phaser-engine-.js) MUST NOT satisfy required-chunks or phaser-engine-chunk
      const decoyInventory = makeHealthyInventory().filter(
        (e) => !e.relativePath.startsWith('assets/phaser-engine-'),
      );
      decoyInventory.push(
        {
          relativePath: 'assets/phaser-engine-Ab12Cd34.js.map',
          bytes: 1_000,
          gzipBytes: 500,
          sha256: '9'.repeat(64),
        },
        {
          relativePath: 'assets/phaser-engine-.js',
          bytes: 1_000,
          gzipBytes: 500,
          sha256: 'e'.repeat(64),
        },
      );
      const decoyReport = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: decoyInventory,
      });
      expect(decoyReport.ok).toBe(false);
      expect(decoyReport.violations.some((v) => v.includes('Missing required phaser-engine JS chunk'))).toBe(true);
      expect(decoyReport.violations.some((v) => v.includes('assets/phaser-engine-'))).toBe(true);

      // 3. [Finding #2b & Audit R84 P1 #3] Split/duplicate phaser-engine chunks MUST be summed against maxPhaserChunkBytes
      // Each individual split chunk MUST stay below maxPhaserChunkBytes so the test fails if summing regresses
      const splitEachBytes = 200 * 1024;
      expect(splitEachBytes).toBeLessThan(DEFAULT_BUNDLE_BUDGET_LIMITS.maxPhaserChunkBytes);
      expect(splitEachBytes * 2).toBeGreaterThan(DEFAULT_BUNDLE_BUDGET_LIMITS.maxPhaserChunkBytes);
      const splitPhaserInventory = makeHealthyInventory().filter(
        (e) => !e.relativePath.startsWith('assets/phaser-engine-'),
      );
      splitPhaserInventory.push(
        {
          relativePath: 'assets/phaser-engine-Aa11Bb22.js',
          bytes: splitEachBytes,
          gzipBytes: 52_000,
          sha256: '7'.repeat(64),
        },
        {
          relativePath: 'assets/phaser-engine-Cc33Dd44.js',
          bytes: splitEachBytes,
          gzipBytes: 52_000,
          sha256: '8'.repeat(64),
        },
      );
      const splitReport = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: splitPhaserInventory,
      });
      expect(splitReport.ok).toBe(false);
      expect(splitReport.phaserChunk?.chunkCount).toBe(2);
      expect(splitReport.phaserChunk?.bytes).toBe(splitEachBytes * 2);
      expect(splitReport.violations.some((v) => v.includes('across 2 file(s)'))).toBe(true);

      // 4. [Finding #2c] Nested JS chunk under assets/chunks/ exceeding 1024 KiB MUST fail largest-js-chunk
      const nestedOversizedInventory = [
        ...makeHealthyInventory().map((e) => ({ ...e, bytes: 10_000, gzipBytes: 2_000 })),
        {
          relativePath: 'assets/chunks/vendor-Ab12Cd34.js',
          bytes: 1_100 * 1024,
          gzipBytes: 220_000,
          sha256: '6'.repeat(64),
        },
      ];
      const nestedReport = evaluateBundleBudget({
        distDir: join(rootDir, 'dist'),
        inventory: nestedOversizedInventory,
      });
      expect(nestedReport.ok).toBe(false);
      expect(nestedReport.largestJsChunk?.path).toBe('assets/chunks/vendor-Ab12Cd34.js');
      expect(nestedReport.violations.some((v) => v.includes('assets/chunks/vendor-Ab12Cd34.js'))).toBe(true);
    });
  });

  it('rejects symlinks inside distDir, symlinked distDir, malformed inventory, and invalid/contradictory baselines', () => {
    withTempDir('ashtide-budget-hardening-', (rootDir) => {
      // [Finding #3] Symlink/junction inside distDir MUST fail (never silently count 0 B)
      const distWithLink = join(rootDir, 'dist-with-link');
      writeHealthyDiskDist(distWithLink);
      const externalDir = join(rootDir, 'external-dir');
      mkdirSync(externalDir, { recursive: true });
      writeFileSync(join(externalDir, 'huge.js'), 'x'.repeat(1024), 'utf8');
      symlinkSync(
        externalDir,
        join(distWithLink, 'assets', 'linked-sub'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      expect(() => evaluateBundleBudget({ distDir: distWithLink })).toThrow(/symlink|special/i);

      // Symlink/junction as distDir itself MUST also be rejected
      const realDist = join(rootDir, 'real-dist');
      writeHealthyDiskDist(realDist);
      const linkedDist = join(rootDir, 'linked-dist');
      symlinkSync(realDist, linkedDist, process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => evaluateBundleBudget({ distDir: linkedDist })).toThrow(/must be a real directory/i);

      // [Finding #7] Malformed programmatic inventory & whitespace baselinePath MUST throw
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: [
            { relativePath: 'index.html', bytes: -100, gzipBytes: 10, sha256: '0'.repeat(64) },
          ],
        }),
      ).toThrow(/non-negative safe integers/);
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: [
            { relativePath: 'index.html', bytes: Number.NaN, gzipBytes: 10, sha256: '0'.repeat(64) },
          ],
        }),
      ).toThrow(/non-negative safe integers/);
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: makeHealthyInventory(),
          baselinePath: '   ',
        }),
      ).toThrow(/Invalid baselinePath/);

      // Contradictory distTotalBytes, negative distTotalBytes, duplicate path, and whitespace path in baseline JSON
      const writeJson = (name: string, obj: unknown): string => {
        const p = join(rootDir, name);
        writeFileSync(p, JSON.stringify(obj), 'utf8');
        return p;
      };
      const contradictoryBase = writeJson('contradict.json', {
        distTotalBytes: 100,
        distTotalGzipBytes: 50,
        files: [{ path: 'index.html', bytes: 2_000, gzipBytes: 50 }],
      });
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: makeHealthyInventory(),
          baselinePath: contradictoryBase,
        }),
      ).toThrow(/does not match sum of files/);

      const negTotalBase = writeJson('neg-total.json', {
        distTotalBytes: -5,
        files: [{ path: 'index.html', bytes: 10, gzipBytes: 5 }],
      });
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: makeHealthyInventory(),
          baselinePath: negTotalBase,
        }),
      ).toThrow(/malformed distTotalBytes/);

      const dupPathBase = writeJson('dup-path.json', {
        files: [
          { path: 'index.html', bytes: 10, gzipBytes: 5 },
          { path: 'index.html', bytes: 10, gzipBytes: 5 },
        ],
      });
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: makeHealthyInventory(),
          baselinePath: dupPathBase,
        }),
      ).toThrow(/duplicate file entry/);

      const blankPathBase = writeJson('blank-path.json', {
        files: [{ path: '   ', bytes: 10, gzipBytes: 5 }],
      });
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: makeHealthyInventory(),
          baselinePath: blankPathBase,
        }),
      ).toThrow(/malformed file entry/);

      // Disk zipPath checks: real file PASS/FAIL, missing ZIP, directory/symlink ZIP
      const smallZip = join(rootDir, 'small.zip');
      writeFileSync(smallZip, new Uint8Array(128));
      const zipPass = evaluateBundleBudget({ distDir: realDist, zipPath: smallZip });
      expect(zipPass.ok).toBe(true);
      expect(zipPass.zipBytes).toBe(128);

      const zipFail = evaluateBundleBudget({
        distDir: realDist,
        zipPath: smallZip,
        limits: { maxZipBytes: 64 },
      });
      expect(zipFail.ok).toBe(false);
      expect(zipFail.violations.some((v) => v.includes('Playable ZIP archive'))).toBe(true);

      expect(() =>
        evaluateBundleBudget({ distDir: realDist, zipPath: join(rootDir, 'missing.zip') }),
      ).toThrow(/ZIP archive not found/);
      expect(() => evaluateBundleBudget({ distDir: realDist, zipPath: linkedDist })).toThrow(
        /must be a regular file/,
      );

      // File symlink baseline check (where OS grants symlink creation without elevation)
      const validBase = writeJson('valid-base.json', {
        versionTag: 'v0.1.0+08236f3',
        distTotalBytes: 2_571_923,
        distTotalGzipBytes: 704_672,
        files: [
          { path: 'assets/index-C9K2nqm7.js', bytes: 2_569_252, gzipBytes: 703_600 },
          { path: 'index.html', bytes: 2_671, gzipBytes: 1_072 },
        ],
      });
      const baseReport = evaluateBundleBudget({
        distDir: realDist,
        inventory: makeHealthyInventory(),
        baselinePath: validBase,
      });
      expect(baseReport.ok).toBe(true);
      expect(baseReport.baseline?.deltaTotalRawPct).toBeCloseTo(-5.9, 1);
      expect(baseReport.baseline?.deltaTotalGzipPct).toBeCloseTo(-3.6, 1);

      // [Audit e576ecf1 P3-1] Unconditional Windows junction / dir symlink check on baselinePath
      expect(() =>
        evaluateBundleBudget({
          distDir: realDist,
          inventory: makeHealthyInventory(),
          baselinePath: linkedDist,
        }),
      ).toThrow(/must be a regular file/);

      const fileLinkBase = join(rootDir, 'base-file-link.json');
      let fileSymlinkCreated = false;
      try {
        symlinkSync(validBase, fileLinkBase, 'file');
        fileSymlinkCreated = true;
      } catch {
        // Unprivileged Windows without Developer Mode may return EPERM for file symlinks
      }
      if (fileSymlinkCreated) {
        expect(() =>
          evaluateBundleBudget({
            distDir: realDist,
            inventory: makeHealthyInventory(),
            baselinePath: fileLinkBase,
          }),
        ).toThrow(/must be a regular file/);
      }
    });
  });

  it('parses CLI flags strictly, exercises text/--help/--json/--zip CLI modes, and enforces direct subprocess execution (incl. Windows case-insensitivity)', () => {
    expect(parseBudgetCliArgs([])).toEqual({
      help: false,
      json: false,
      precompress: false,
      distDir: 'dist',
    });
    expect(
      parseBudgetCliArgs([
        '--dir=out-dist',
        '--zip',
        'release/a.zip',
        '--baseline=prev/build-info.json',
        '--max-raw=2500000',
        '--max-gzip=700000',
        '--max-chunk=650000',
        '--max-phaser=600000',
        '--max-html=32768',
        '--max-zip=700000',
        '--json',
      ]),
    ).toEqual({
      help: false,
      json: true,
      precompress: false,
      distDir: 'out-dist',
      zipPath: 'release/a.zip',
      baselinePath: 'prev/build-info.json',
      maxTotalRawBytes: 2_500_000,
      maxTotalGzipBytes: 700_000,
      maxSingleJsChunkBytes: 650_000,
      maxPhaserChunkBytes: 600_000,
      maxIndexHtmlBytes: 32_768,
      maxZipBytes: 700_000,
    });
    expect(() => parseBudgetCliArgs(['--max-raw=0'])).toThrow(/Invalid --max-raw/);
    expect(() => parseBudgetCliArgs(['--max-gzip=abc'])).toThrow(/Invalid --max-gzip/);
    expect(() => parseBudgetCliArgs(['--unknown'])).toThrow(/Unknown CLI argument/);

    withTempDir('ashtide-budget-cli-', (rootDir) => {
      const distDir = join(rootDir, 'dist');
      writeHealthyDiskDist(distDir);
      const zipFile = join(rootDir, 'pkg.zip');
      writeFileSync(zipFile, new Uint8Array(256));

      const logs: string[] = [];
      const errs: string[] = [];
      const logSpy = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
      const errSpy = vi.spyOn(console, 'error').mockImplementation((...a) => errs.push(a.join(' ')));
      try {
        // --help text path
        expect(runBudgetCli(['--help'], rootDir)).toBe(0);
        expect(logs.join('\n')).toContain('Usage:');
        expect(errs).toHaveLength(0);

        // Text PASS path with --zip (and --precompress standalone budget flag)
        logs.length = 0;
        expect(runBudgetCli(['--dir=dist', '--zip=pkg.zip'], rootDir)).toBe(0);
        expect(logs.join('\n')).toContain('[Ashtide Bundle Budget] PASS');
        expect(logs.join('\n')).toContain('256 B');
        expect(errs).toHaveLength(0);
        expect(parseBudgetCliArgs(['--precompress']).precompress).toBe(true);

        // Text FAIL path writes to stderr
        logs.length = 0;
        expect(runBudgetCli(['--dir=dist', '--max-raw=10'], rootDir)).toBe(1);
        expect(errs.join('\n')).toContain('[Ashtide Bundle Budget] FAIL');

        // Text error path writes to stderr
        errs.length = 0;
        expect(runBudgetCli(['--dir=does-not-exist'], rootDir)).toBe(1);
        expect(errs.join('\n')).toContain('Built dist directory not found');

        // JSON PASS & FAIL & error paths (including --precompress default maxZipBytes & explicit --max-zip override)
        logs.length = 0;
        errs.length = 0;
        expect(runBudgetCli(['--dir=dist', '--zip=pkg.zip', '--json'], rootDir)).toBe(0);
        expect(errs).toHaveLength(0);
        const parsed = JSON.parse(logs[0]!) as BundleBudgetReport;
        expect(parsed.ok).toBe(true);
        expect(parsed.distDir).toBe(resolve(rootDir, 'dist'));
        expect(parsed.zipBytes).toBe(256);

        logs.length = 0;
        expect(runBudgetCli(['--dir=dist', '--zip=pkg.zip', '--precompress', '--json'], rootDir)).toBe(0);
        const precompParsed = JSON.parse(logs[0]!) as BundleBudgetReport;
        expect(precompParsed.ok).toBe(true);
        expect(precompParsed.limits.maxZipBytes).toBe(DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES);

        logs.length = 0;
        expect(
          runBudgetCli(['--dir=dist', '--zip=pkg.zip', '--precompress', '--max-zip=512', '--json'], rootDir),
        ).toBe(0);
        const overrideParsed = JSON.parse(logs[0]!) as BundleBudgetReport;
        expect(overrideParsed.ok).toBe(true);
        expect(overrideParsed.limits.maxZipBytes).toBe(512);

        logs.length = 0;
        expect(runBudgetCli(['--dir=does-not-exist', '--json'], rootDir)).toBe(1);
        const missingParsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
        expect(missingParsed.ok).toBe(false);
        expect(missingParsed.violations[0]).toContain('Built dist directory not found');

        // [Audit R57 P1-3] Windows root-relative CLI path (/dist-...) must resolve against projectRoot's drive, not process.cwd()
        if (process.platform === 'win32') {
          const altDrive = process.cwd().toUpperCase().startsWith('Z:') ? 'Y:' : 'Z:';
          logs.length = 0;
          expect(
            runBudgetCli(
              ['--dir=/budget-cross-drive-check', '--json'],
              `${altDrive}\\ashtide-synthetic-root`,
            ),
          ).toBe(1);
          const crossDriveParsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
          expect(crossDriveParsed.ok).toBe(false);
          expect(crossDriveParsed.violations[0]).toContain(`${altDrive}\\budget-cross-drive-check`);
        }
      } finally {
        logSpy.mockRestore();
        errSpy.mockRestore();
      }

      // [Audit P3 #2] Whitespace-only zipPath MUST throw consistently even when zipBytes is provided
      expect(() =>
        evaluateBundleBudget({ distDir, zipBytes: 100, zipPath: '   ' }),
      ).toThrow(/Invalid zipPath/);

      // [3ca048a4 P3 #2] readBaselineBuildInfo + preloadedBaseline parity, mutual exclusion, and malformed manual input rejection
      const validBasePath = join(rootDir, 'valid-base.json');
      writeFileSync(
        validBasePath,
        JSON.stringify({
          versionTag: 'v0.1.0+prev123',
          distTotalBytes: 100,
          distTotalGzipBytes: 50,
          files: [{ path: 'index.html', bytes: 100, gzipBytes: 50 }],
        }),
        'utf8',
      );
      const preloaded = readBaselineBuildInfo(validBasePath);
      const viaPreloaded = evaluateBundleBudget({ distDir, preloadedBaseline: preloaded });
      const viaPath = evaluateBundleBudget({ distDir, baselinePath: validBasePath });
      expect(viaPreloaded.baseline).toEqual(viaPath.baseline);
      expect(() =>
        evaluateBundleBudget({ distDir, baselinePath: validBasePath, preloadedBaseline: preloaded }),
      ).toThrow(/Cannot specify both baselinePath and preloadedBaseline/);
      expect(() =>
        evaluateBundleBudget({
          distDir,
          preloadedBaseline: {
            ...preloaded,
            totalRawBytes: 999,
          },
        }),
      ).toThrow(/Invalid preloadedBaseline/);
      expect(() =>
        evaluateBundleBudget({
          distDir,
          preloadedBaseline: {
            ...preloaded,
            files: [{ path: 'index.html', bytes: Number.NaN, gzipBytes: 10 }],
          },
        }),
      ).toThrow(/Invalid preloadedBaseline/);

      // [Finding #1 & #9] Direct subprocess execution with cwd=rootDir (and mixed-case script path on Windows) MUST execute CLI and return exit 1 on violation
      const scriptPath =
        process.platform === 'win32'
          ? resolve(CONFIG_ROOT, 'tools/RELEASE/budget.ts')
          : resolve(CONFIG_ROOT, 'tools/release/budget.ts');
      const subRes = spawnSync(
        process.execPath,
        [scriptPath, '--dir=dist', '--max-raw=1', '--json'],
        {
          cwd: rootDir,
          encoding: 'utf8',
          stdio: 'pipe',
          windowsHide: true,
          timeout: 15_000,
        },
      );
      expect(subRes.error).toBeUndefined();
      expect(subRes.status).toBe(1);
      const subParsed = JSON.parse(String(subRes.stdout ?? '')) as BundleBudgetReport;
      expect(subParsed.ok).toBe(false);
      expect(subParsed.distDir).toBe(resolve(rootDir, 'dist'));
    });
  });

  it('[Audit R151 #1/#5/#8] rejects NTFS ADS/device/drive-relative paths, ASCII control chars before trim, -0 leakage, and unsafe integer sum overflow', () => {
    // R151 #5: CLI control characters before .trim() MUST throw (not be silently stripped)
    for (const badArgv of [
      ['--dir=\ndist\r'],
      ['--zip', '\tpkg.zip\n'],
      ['--max-raw=\n1000\r'],
      ['--dir=dist\x00evil'],
      ['--baseline=base\x1b[31m.json'],
    ]) {
      expect(() => parseBudgetCliArgs(badArgv)).toThrow(/control character/i);
    }

    // R151 #5: requiredChunkPrefixes control characters rejected
    expect(() => resolveBundleBudgetLimits({ requiredChunkPrefixes: ['assets/index-\n'] })).toThrow(
      /requiredChunkPrefixes/i,
    );

    withTempDir('ashtide-budget-r151-', (rootDir) => {
      const distDir = join(rootDir, 'dist');
      writeHealthyDiskDist(distDir);

      // R151 #1: NTFS ADS (:), device prefix, drive-relative, and reserved device names rejected across API & CLI
      const validBase = join(rootDir, 'valid-base.json');
      writeFileSync(
        validBase,
        JSON.stringify({
          versionTag: 'v0.1.0+r151',
          distTotalBytes: 3_115_000,
          distTotalGzipBytes: 860_000,
          files: [{ path: 'index.html', bytes: 3_115_000, gzipBytes: 860_000 }],
        }),
        'utf8',
      );
      const smallZip = join(rootDir, 'small.zip');
      writeFileSync(smallZip, new Uint8Array(128));

      for (const badZip of [
        `${smallZip}::$DATA`,
        `${smallZip}:Zone.Identifier`,
        join(rootDir, 'CON'),
        'C:small.zip',
        '\\\\?\\C:\\small.zip',
      ]) {
        expect(() => evaluateBundleBudget({ distDir, zipPath: badZip })).toThrow(/Invalid zipPath/i);
      }
      for (const badBase of [
        `${validBase}::$DATA`,
        `${validBase}:hidden`,
        join(rootDir, 'NUL'),
        'C:valid-base.json',
        '\\\\?\\C:\\valid-base.json',
      ]) {
        expect(() => readBaselineBuildInfo(badBase)).toThrow(/Invalid baselinePath/i);
      }
      for (const badDist of [
        `${distDir}:ads`,
        join(rootDir, 'AUX'),
        'C:dist',
        '\\\\?\\C:\\dist',
        '\ndist\r',
      ]) {
        expect(() => evaluateBundleBudget({ distDir: badDist, inventory: makeHealthyInventory() })).toThrow(
          /Invalid distDir/i,
        );
      }

      // On Windows NTFS, verify a real oversized ZIP + tiny :tiny ADS stream cannot bypass maxZipBytes
      if (process.platform === 'win32') {
        const oversizedZip = join(rootDir, 'oversized.zip');
        writeFileSync(oversizedZip, new Uint8Array(2 * 1024 * 1024));
        const adsPath = `${oversizedZip}:tiny`;
        let adsCreated = false;
        try {
          writeFileSync(adsPath, new Uint8Array([1, 2, 3, 4]));
          adsCreated = true;
        } catch {
          // Non-NTFS temp filesystem may not support ADS
        }
        if (adsCreated) {
          expect(() => evaluateBundleBudget({ distDir, zipPath: adsPath })).toThrow(/Invalid zipPath/i);
          const logs: string[] = [];
          const spy = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
          try {
            expect(runBudgetCli(['--dir=dist', '--zip=oversized.zip:tiny', '--json'], rootDir)).toBe(1);
            const parsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
            expect(parsed.ok).toBe(false);
            expect(parsed.violations[0]).toMatch(/Invalid zipPath/i);
          } finally {
            spy.mockRestore();
          }
        }
      }

      // runBudgetCli rejects drive-relative C:dist against projectRoot
      {
        const logs: string[] = [];
        const spy = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
        try {
          expect(runBudgetCli(['--dir=C:dist', '--json'], rootDir)).toBe(1);
          const parsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
          expect(parsed.ok).toBe(false);
          expect(parsed.violations[0]).toMatch(/Invalid distDir/i);
        } finally {
          spy.mockRestore();
        }
      }

      // R151 #5: control chars in baseline JSON file paths & inventory relativePath rejected
      const ctrlBase = join(rootDir, 'ctrl-base.json');
      writeFileSync(
        ctrlBase,
        JSON.stringify({
          files: [{ path: '\nindex.html\r', bytes: 10, gzipBytes: 5 }],
        }),
        'utf8',
      );
      expect(() => readBaselineBuildInfo(ctrlBase)).toThrow(/malformed file entry/i);

      expect(() =>
        evaluateBundleBudget({
          distDir,
          inventory: [{ relativePath: 'index.html\x00', bytes: 10, gzipBytes: 5, sha256: 'a'.repeat(64) }],
        }),
      ).toThrow(/Invalid inventory entry/i);

      // R151 #8: roundPct MUST NOT leak -0 on small negative deltas; -0 bytes/zipBytes MUST normalize to +0
      const tinyDeltaInventory: ArtifactEntry[] = [
        ...makeHealthyInventory().slice(0, -1),
        {
          relativePath: 'index.html',
          bytes: 3_114_900 - makeHealthyInventory().slice(0, -1).reduce((s, e) => s + e.bytes, 0),
          gzipBytes: 859_950 - makeHealthyInventory().slice(0, -1).reduce((s, e) => s + e.gzipBytes, 0),
          sha256: '5'.repeat(64),
        },
      ];
      const negZeroReport = evaluateBundleBudget({
        distDir,
        inventory: tinyDeltaInventory,
        baselinePath: validBase,
        zipBytes: -0,
      });
      expect(Object.is(negZeroReport.zipBytes, 0)).toBe(true);
      expect(negZeroReport.baseline?.deltaTotalRawBytes).toBe(-100);
      expect(Object.is(negZeroReport.baseline?.deltaTotalRawPct, 0)).toBe(true);
      expect(Object.is(negZeroReport.baseline?.deltaTotalGzipPct, 0)).toBe(true);

      const zeroEntryReport = evaluateBundleBudget({
        distDir,
        inventory: [{ relativePath: 'index.html', bytes: -0, gzipBytes: -0, sha256: 'a'.repeat(64) }],
      });
      expect(Object.is(zeroEntryReport.totalRawBytes, 0)).toBe(true);
      expect(Object.is(zeroEntryReport.totalGzipBytes, 0)).toBe(true);
      expect(Object.is(zeroEntryReport.indexHtmlBytes, 0)).toBe(true);

      // R151 #8: safe-integer sum overflow in readBaselineBuildInfo & evaluateBundleBudget throws cleanly
      const overflowBase = join(rootDir, 'overflow-base.json');
      writeFileSync(
        overflowBase,
        JSON.stringify({
          files: [
            { path: 'a.js', bytes: Number.MAX_SAFE_INTEGER, gzipBytes: 10 },
            { path: 'b.js', bytes: Number.MAX_SAFE_INTEGER, gzipBytes: 10 },
          ],
        }),
        'utf8',
      );
      expect(() => readBaselineBuildInfo(overflowBase)).toThrow(/overflow/i);

      expect(() =>
        evaluateBundleBudget({
          distDir,
          inventory: [
            { relativePath: 'assets/phaser-engine-Ab12Cd34.js', bytes: Number.MAX_SAFE_INTEGER, gzipBytes: 10, sha256: 'a'.repeat(64) },
            { relativePath: 'assets/phaser-engine-Ef56Gh78.js', bytes: Number.MAX_SAFE_INTEGER, gzipBytes: 10, sha256: 'b'.repeat(64) },
          ],
        }),
      ).toThrow(/overflow/i);
    });
  });

  it('[Audit R159 B-3 P2] forwards custom projectRoot baseDir consistently on POSIX workspaces containing colons or reserved ancestor names', () => {
    const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    try {
      const colonRoot = resolve('/builds/org:ashtide/aux/workspace');
      // 1. runBudgetCli with custom projectRoot MUST strip colonRoot consistently instead of failing with raw-colon against process.cwd()
      const logs: string[] = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
      try {
        expect(runBudgetCli(['--dir=dist', '--json'], colonRoot)).toBe(1);
        const parsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
        expect(parsed.ok).toBe(false);
        expect(parsed.violations[0]).toContain('Built dist directory not found');
        expect(parsed.violations[0]).not.toMatch(/forbidden colon\/ADS|reserved device/i);

        // User-supplied colon or reserved segment in the target path MUST STILL be rejected!
        logs.length = 0;
        expect(runBudgetCli(['--dir=dist:ads', '--json'], colonRoot)).toBe(1);
        const adsParsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
        expect(adsParsed.violations[0]).toMatch(/Invalid distDir.*forbidden colon\/ADS/i);

        logs.length = 0;
        expect(runBudgetCli(['--dir=AUX', '--json'], colonRoot)).toBe(1);
        const auxParsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
        expect(auxParsed.violations[0]).toMatch(/Invalid distDir.*reserved device/i);

        // [Audit R160-3a P2] runBudgetCli with --dir=. directly inside a colon-named root MUST NOT double-validate into false raw-colon rejection
        logs.length = 0;
        const directColonRoot = resolve('/builds/org:ashtide');
        expect(runBudgetCli(['--dir=.', '--json'], directColonRoot)).toBe(1);
        const dotParsed = JSON.parse(logs[0]!) as { ok: boolean; violations: string[] };
        expect(dotParsed.ok).toBe(false);
        expect(dotParsed.violations[0]).toContain('Built dist directory not found');
        expect(dotParsed.violations[0]).not.toMatch(/forbidden colon\/ADS|reserved device/i);
      } finally {
        spy.mockRestore();
      }

      // 2. evaluateBundleBudget with explicit baseDir accepts distDir/zipPath AND preloadedBaseline under ambient POSIX colon/reserved root (R160-1 P1)
      const report = evaluateBundleBudget({
        distDir: resolve(colonRoot, 'dist'),
        baseDir: colonRoot,
        inventory: makeHealthyInventory(),
        zipPath: resolve(colonRoot, 'release/pkg.zip'),
        zipBytes: 256,
        preloadedBaseline: {
          baselinePath: resolve(colonRoot, 'release/build-info.json'),
          versionTag: 'v0.1.0+prev',
          totalRawBytes: 100,
          totalGzipBytes: 50,
          files: [{ path: 'index.html', bytes: 100, gzipBytes: 50 }],
        },
      });
      expect(report.ok).toBe(true);
      expect(report.baseline?.baselinePath).toBe(resolve(colonRoot, 'release/build-info.json'));

      // 3. readBaselineBuildInfo with explicit baseDir accepts baseline under ambient POSIX colon/reserved root (reaches ENOENT, not colon rejection)
      expect(() => readBaselineBuildInfo(resolve(colonRoot, 'base.json'), colonRoot)).toThrow(
        /Baseline build-info\.json not found/,
      );
      expect(() => readBaselineBuildInfo(resolve(colonRoot, 'base.json:ads'), colonRoot)).toThrow(
        /Invalid baselinePath.*forbidden colon\/ADS/i,
      );

      // 4. Malformed baseDir (empty/whitespace/control chars) rejected consistently
      for (const badBaseDir of ['', '   ', '/tmp/\nevil']) {
        expect(() =>
          evaluateBundleBudget({
            distDir: 'dist',
            baseDir: badBaseDir,
            inventory: makeHealthyInventory(),
          }),
        ).toThrow(/Invalid baseDir/i);
        expect(() => readBaselineBuildInfo('base.json', badBaseDir)).toThrow(/Invalid baseDir/i);
      }
    } finally {
      if (origPlatformDesc !== undefined) {
        Object.defineProperty(process, 'platform', origPlatformDesc);
      }
    }
  });

  it('[R181-2 & R181-3] rejects Windows device-prefix/drive-relative baseDir and handles invalid runBudgetCli projectRoot inside try/catch', () => {
    // R181-2: evaluateBundleBudget and readBaselineBuildInfo reject Windows device prefixes & drive-relative baseDir
    for (const badBaseDir of [
      '\\\\?\\C:\\tmp',
      '\\\\.\\pipe',
      '\\\\?\\UNC\\server\\share',
      '//?/D:/tmp',
      'C:rel',
      null as unknown as string,
    ]) {
      expect(
        () =>
          evaluateBundleBudget({
            distDir: 'dist',
            baseDir: badBaseDir,
            inventory: makeHealthyInventory(),
          }),
        `evaluateBundleBudget should reject baseDir=${JSON.stringify(badBaseDir)}`,
      ).toThrow(/Invalid baseDir/i);
      expect(
        () => readBaselineBuildInfo('base.json', badBaseDir),
        `readBaselineBuildInfo should reject baseDir=${JSON.stringify(badBaseDir)}`,
      ).toThrow(/Invalid baseDir/i);
    }

    // R181-3: runBudgetCli validates projectRoot inside try/catch without premature resolve(projectRoot)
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
        '/tmp/\nevil',
        null as unknown as string,
      ]) {
        logs.length = 0;
        errs.length = 0;
        const exitCode = runBudgetCli(['--dir=dist', '--json'], badRoot);
        expect(exitCode, `runBudgetCli should return 1 for projectRoot=${JSON.stringify(badRoot)}`).toBe(1);
        expect(errs).toHaveLength(0);
        expect(logs.length).toBeGreaterThan(0);
        const parsed = JSON.parse(logs[0]!) as {
          schemaVersion: number;
          ok: boolean;
          violations: string[];
        };
        expect(parsed.schemaVersion).toBe(1);
        expect(parsed.ok).toBe(false);
        expect(parsed.violations[0]).toMatch(/Invalid baseDir/i);
      }
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
