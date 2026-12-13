/// <reference path="./node-env.d.ts" />
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectDirectoryInventory,
  compareCodePoint,
  type ArtifactEntry,
} from './repro.ts';

export interface BundleBudgetLimits {
  readonly maxTotalRawBytes: number;
  readonly maxTotalGzipBytes: number;
  readonly maxSingleJsChunkBytes: number;
  readonly maxPhaserChunkBytes: number;
  readonly maxIndexHtmlBytes: number;
  readonly maxZipBytes: number;
  readonly requiredChunkPrefixes: readonly string[];
}

export const DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES = 2_400 * 1024;

export const DEFAULT_BUNDLE_BUDGET_LIMITS: BundleBudgetLimits = Object.freeze({
  // Guardrails calibrated against github/main@8928fcd0 + Phaser Slim Round-4E 7-chunk build
  // (zero-cycle split: phaser-engine, game-audio, game-data, game-sim, game-render, game-ui, index;
  // phaser-engine ~316.7 KB raw / 83.9 KB gz9 / 68.6 KiB br11 after pruning FX/Utility pipelines,
  // atlas parsers, DynamicTexture, GenerateTexture, AnimationManager, math 3D/easing/Vector2 extras,
  // Camera follow/FX & Camera2D effects, ScenePlugin transitions, UpdateList idle queue,
  // InputPlugin GameObject hit-test/drag/dropZones, PluginManager dynamic loader/installers,
  // Device Features cold-boot Canvas2D probe & global mutations, ToJSON, Matrix4/Vector3 3D,
  // Device Video/Audio/CanvasFeatures/Fullscreen/DebugHeader, PathFollower/Texture/PostPipeline/GetBounds
  // components, BitmapMask/GeometryMask, Utils.Array/StableSort, Structs.Map/List, DataManager,
  // CacheManager, KeyCombo, Snapshot, Geom Circle/Ellipse/Triangle/Line & Rectangle sampling,
  // Display.Color HSV/helpers, RandomDataGenerator extras, Loader.Events, GetPhysicsPlugins,
  // CreateDOMContainer, and Windows FX duplicate module ID):
  // immediately catches chunk-collapse regressions or Phaser regressions back to Round-4D (~333 KB),
  // Round-4C (~341 KB), Round-4B (~348 KB), Round-4A Batch 2 (~355 KB), Batch 1 (~372 KB),
  // Round-3 (~394 KB), Round-2 (~456 KB), Round-1 (~528 KB), or full stock Phaser (~1.19 MB).
  maxTotalRawBytes: 3_100_000,
  maxTotalGzipBytes: 860_000,
  maxSingleJsChunkBytes: 1_024 * 1024,
  maxPhaserChunkBytes: 314 * 1024,
  maxIndexHtmlBytes: 12 * 1024,
  maxZipBytes: 880 * 1024,
  requiredChunkPrefixes: Object.freeze([
    'assets/index-',
    'assets/phaser-engine-',
    'assets/game-sim-',
    'assets/game-data-',
    'assets/game-audio-',
    'assets/game-render-',
    'assets/game-ui-',
  ]),
});

export interface BudgetCheckItem {
  readonly id: string;
  readonly label: string;
  readonly ok: boolean;
  readonly actual: number;
  readonly limit: number;
  readonly unit: 'bytes' | 'count';
  readonly detail: string;
}

export interface ChunkDeltaEntry {
  readonly group: string;
  readonly baselineBytes: number | null;
  readonly currentBytes: number | null;
  readonly deltaBytes: number | null;
  readonly baselineGzipBytes: number | null;
  readonly currentGzipBytes: number | null;
  readonly deltaGzipBytes: number | null;
}

export interface BundleBaselineComparison {
  readonly baselinePath: string;
  readonly baselineVersionTag: string | null;
  readonly baselineTotalRawBytes: number;
  readonly baselineTotalGzipBytes: number;
  readonly deltaTotalRawBytes: number;
  readonly deltaTotalGzipBytes: number;
  readonly deltaTotalRawPct: number | null;
  readonly deltaTotalGzipPct: number | null;
  readonly chunks: readonly ChunkDeltaEntry[];
}

export interface BundleBudgetReport {
  readonly schemaVersion: 1;
  readonly ok: boolean;
  readonly distDir: string;
  readonly zipPath: string | null;
  readonly limits: BundleBudgetLimits;
  readonly totalFiles: number;
  readonly totalRawBytes: number;
  readonly totalGzipBytes: number;
  readonly zipBytes: number | null;
  readonly largestJsChunk: { readonly path: string; readonly bytes: number; readonly gzipBytes: number } | null;
  readonly phaserChunk: {
    readonly path: string;
    readonly bytes: number;
    readonly gzipBytes: number;
    readonly chunkCount: number;
  } | null;
  readonly indexHtmlBytes: number | null;
  readonly checks: readonly BudgetCheckItem[];
  readonly baseline: BundleBaselineComparison | null;
  readonly violations: readonly string[];
}

export interface PreloadedBaselineFile {
  readonly path: string;
  readonly bytes: number;
  readonly gzipBytes: number;
}

export interface PreloadedBaselineBuildInfo {
  readonly baselinePath: string;
  readonly versionTag: string | null;
  readonly totalRawBytes: number;
  readonly totalGzipBytes: number;
  readonly files: readonly PreloadedBaselineFile[];
}

export interface EvaluateBundleBudgetOptions {
  readonly distDir: string;
  readonly inventory?: readonly ArtifactEntry[];
  readonly zipPath?: string;
  readonly zipBytes?: number;
  readonly baselinePath?: string;
  readonly preloadedBaseline?: PreloadedBaselineBuildInfo;
  readonly limits?: Partial<BundleBudgetLimits>;
}

export interface ParsedBudgetCliArgs {
  readonly help: boolean;
  readonly json: boolean;
  readonly precompress: boolean;
  readonly distDir: string;
  readonly zipPath?: string;
  readonly baselinePath?: string;
  readonly maxTotalRawBytes?: number;
  readonly maxTotalGzipBytes?: number;
  readonly maxSingleJsChunkBytes?: number;
  readonly maxPhaserChunkBytes?: number;
  readonly maxIndexHtmlBytes?: number;
  readonly maxZipBytes?: number;
}

function assertPositiveBudgetInt(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`Invalid budget limit ${name}=${String(value)}: expected positive safe integer`);
  }
  return value;
}

export function resolveBundleBudgetLimits(
  overrides: Partial<BundleBudgetLimits> = {},
): BundleBudgetLimits {
  const requiredChunkPrefixes =
    overrides.requiredChunkPrefixes !== undefined
      ? [...overrides.requiredChunkPrefixes]
      : [...DEFAULT_BUNDLE_BUDGET_LIMITS.requiredChunkPrefixes];

  for (let i = 0; i < requiredChunkPrefixes.length; i += 1) {
    const prefix = requiredChunkPrefixes[i]!;
    if (typeof prefix !== 'string' || prefix.trim().length === 0) {
      throw new Error('Invalid budget limit requiredChunkPrefixes: entries must be non-empty strings');
    }
  }

  return {
    maxTotalRawBytes: assertPositiveBudgetInt(
      'maxTotalRawBytes',
      overrides.maxTotalRawBytes ?? DEFAULT_BUNDLE_BUDGET_LIMITS.maxTotalRawBytes,
    ),
    maxTotalGzipBytes: assertPositiveBudgetInt(
      'maxTotalGzipBytes',
      overrides.maxTotalGzipBytes ?? DEFAULT_BUNDLE_BUDGET_LIMITS.maxTotalGzipBytes,
    ),
    maxSingleJsChunkBytes: assertPositiveBudgetInt(
      'maxSingleJsChunkBytes',
      overrides.maxSingleJsChunkBytes ?? DEFAULT_BUNDLE_BUDGET_LIMITS.maxSingleJsChunkBytes,
    ),
    maxPhaserChunkBytes: assertPositiveBudgetInt(
      'maxPhaserChunkBytes',
      overrides.maxPhaserChunkBytes ?? DEFAULT_BUNDLE_BUDGET_LIMITS.maxPhaserChunkBytes,
    ),
    maxIndexHtmlBytes: assertPositiveBudgetInt(
      'maxIndexHtmlBytes',
      overrides.maxIndexHtmlBytes ?? DEFAULT_BUNDLE_BUDGET_LIMITS.maxIndexHtmlBytes,
    ),
    maxZipBytes: assertPositiveBudgetInt(
      'maxZipBytes',
      overrides.maxZipBytes ?? DEFAULT_BUNDLE_BUDGET_LIMITS.maxZipBytes,
    ),
    requiredChunkPrefixes,
  };
}

/**
 * Normalizes a Vite/Rolldown 8-char content-hashed artifact path like
 * `assets/phaser-engine-CzPOGjZb.js` or `assets/index-A-7xK9mP.js` into a stable
 * logical group key (`assets/phaser-engine-*.js`) while leaving unhashed hyphenated
 * filenames (`assets/phaser-engine.js`, `assets/foo-renderer.js`) untouched.
 */
export function normalizeArtifactGroupKey(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/');
  const hashedMatch = /^(assets\/.+)-([A-Za-z0-9_-]{8})(\.(?:m?js|css))$/i.exec(normalized);
  if (
    hashedMatch !== null &&
    hashedMatch[1] !== undefined &&
    hashedMatch[2] !== undefined &&
    hashedMatch[3] !== undefined &&
    /[A-Z0-9]/.test(hashedMatch[2])
  ) {
    return `${hashedMatch[1]}-*${hashedMatch[3].toLowerCase()}`;
  }
  return normalized;
}

export function readBaselineBuildInfo(baselinePath: string): PreloadedBaselineBuildInfo {
  if (typeof baselinePath !== 'string' || baselinePath.trim().length === 0) {
    throw new Error('Invalid baselinePath: expected non-empty file path');
  }
  const resolved = resolve(baselinePath.trim());
  if (!existsSync(resolved)) {
    throw new Error(`Baseline build-info.json not found: ${resolved}`);
  }
  const lstat = lstatSync(resolved);
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new Error(`Baseline path must be a regular file (not a directory or symlink): ${resolved}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolved, 'utf8'));
  } catch (err) {
    throw new Error(
      `Failed to parse baseline JSON ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid baseline JSON ${resolved}: expected JSON object`);
  }
  const obj = parsed as Record<string, unknown>;
  const rawFiles = obj['files'];
  if (!Array.isArray(rawFiles)) {
    throw new Error(`Invalid baseline JSON ${resolved}: missing "files" array`);
  }
  const files: PreloadedBaselineFile[] = [];
  const seenPaths = new Set<string>();
  let sumRaw = 0;
  let sumGzip = 0;
  for (let i = 0; i < rawFiles.length; i += 1) {
    const item = rawFiles[i];
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid baseline JSON ${resolved}: files[${i}] must be an object`);
    }
    const rec = item as Record<string, unknown>;
    const rawPathVal =
      typeof rec['path'] === 'string'
        ? rec['path']
        : typeof rec['relativePath'] === 'string'
          ? rec['relativePath']
          : '';
    const pathVal = rawPathVal.trim().replace(/\\/g, '/');
    const bytes = rec['bytes'];
    const gzipBytes = rec['gzipBytes'];
    if (
      pathVal.length === 0 ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      typeof gzipBytes !== 'number' ||
      !Number.isSafeInteger(gzipBytes) ||
      gzipBytes < 0
    ) {
      throw new Error(`Invalid baseline JSON ${resolved}: malformed file entry at files[${i}]`);
    }
    if (seenPaths.has(pathVal)) {
      throw new Error(`Invalid baseline JSON ${resolved}: duplicate file entry "${pathVal}"`);
    }
    seenPaths.add(pathVal);
    files.push({ path: pathVal, bytes, gzipBytes });
    sumRaw += bytes;
    sumGzip += gzipBytes;
  }

  let totalRawBytes = sumRaw;
  if (obj['distTotalBytes'] !== undefined) {
    const rawTotal = obj['distTotalBytes'];
    if (typeof rawTotal !== 'number' || !Number.isSafeInteger(rawTotal) || rawTotal < 0) {
      throw new Error(`Invalid baseline JSON ${resolved}: malformed distTotalBytes`);
    }
    if (rawTotal !== sumRaw) {
      throw new Error(
        `Invalid baseline JSON ${resolved}: distTotalBytes (${rawTotal}) does not match sum of files[] (${sumRaw})`,
      );
    }
    totalRawBytes = rawTotal;
  }

  let totalGzipBytes = sumGzip;
  if (obj['distTotalGzipBytes'] !== undefined) {
    const gzTotal = obj['distTotalGzipBytes'];
    if (typeof gzTotal !== 'number' || !Number.isSafeInteger(gzTotal) || gzTotal < 0) {
      throw new Error(`Invalid baseline JSON ${resolved}: malformed distTotalGzipBytes`);
    }
    if (gzTotal !== sumGzip) {
      throw new Error(
        `Invalid baseline JSON ${resolved}: distTotalGzipBytes (${gzTotal}) does not match sum of files[] (${sumGzip})`,
      );
    }
    totalGzipBytes = gzTotal;
  }

  const versionTag =
    typeof obj['versionTag'] === 'string' && obj['versionTag'].trim().length > 0
      ? obj['versionTag'].trim()
      : null;

  return { baselinePath: resolved, versionTag, totalRawBytes, totalGzipBytes, files };
}

function roundPct(delta: number, baseline: number): number | null {
  if (baseline <= 0) {
    return null;
  }
  return Math.round((delta / baseline) * 1000) / 10;
}

function validatePreloadedBaseline(base: PreloadedBaselineBuildInfo): PreloadedBaselineBuildInfo {
  if (
    base === null ||
    typeof base !== 'object' ||
    typeof base.baselinePath !== 'string' ||
    base.baselinePath.trim().length === 0 ||
    !Array.isArray(base.files) ||
    typeof base.totalRawBytes !== 'number' ||
    !Number.isSafeInteger(base.totalRawBytes) ||
    base.totalRawBytes < 0 ||
    typeof base.totalGzipBytes !== 'number' ||
    !Number.isSafeInteger(base.totalGzipBytes) ||
    base.totalGzipBytes < 0
  ) {
    throw new Error('Invalid preloadedBaseline: malformed baseline summary fields');
  }
  const seen = new Set<string>();
  let sumRaw = 0;
  let sumGzip = 0;
  const normalizedFiles: PreloadedBaselineFile[] = [];
  for (let i = 0; i < base.files.length; i += 1) {
    const f = base.files[i]!;
    const pathVal = typeof f?.path === 'string' ? f.path.trim().replace(/\\/g, '/') : '';
    if (
      pathVal.length === 0 ||
      typeof f.bytes !== 'number' ||
      !Number.isSafeInteger(f.bytes) ||
      f.bytes < 0 ||
      typeof f.gzipBytes !== 'number' ||
      !Number.isSafeInteger(f.gzipBytes) ||
      f.gzipBytes < 0
    ) {
      throw new Error(`Invalid preloadedBaseline: malformed file entry at files[${i}]`);
    }
    if (seen.has(pathVal)) {
      throw new Error(`Invalid preloadedBaseline: duplicate file entry "${pathVal}"`);
    }
    seen.add(pathVal);
    sumRaw += f.bytes;
    sumGzip += f.gzipBytes;
    normalizedFiles.push({ path: pathVal, bytes: f.bytes, gzipBytes: f.gzipBytes });
  }
  if (base.totalRawBytes !== sumRaw) {
    throw new Error(
      `Invalid preloadedBaseline: totalRawBytes (${base.totalRawBytes}) does not match sum of files[] (${sumRaw})`,
    );
  }
  if (base.totalGzipBytes !== sumGzip) {
    throw new Error(
      `Invalid preloadedBaseline: totalGzipBytes (${base.totalGzipBytes}) does not match sum of files[] (${sumGzip})`,
    );
  }
  const versionTag =
    typeof base.versionTag === 'string' && base.versionTag.trim().length > 0
      ? base.versionTag.trim()
      : null;
  return {
    baselinePath: resolve(base.baselinePath.trim()),
    versionTag,
    totalRawBytes: sumRaw,
    totalGzipBytes: sumGzip,
    files: normalizedFiles,
  };
}

function compareAgainstBaseline(
  base: PreloadedBaselineBuildInfo,
  currentInventory: readonly ArtifactEntry[],
  currentTotalRawBytes: number,
  currentTotalGzipBytes: number,
): BundleBaselineComparison {
  const baseGroups = new Map<string, { bytes: number; gzipBytes: number }>();
  for (let i = 0; i < base.files.length; i += 1) {
    const f = base.files[i]!;
    const key = normalizeArtifactGroupKey(f.path);
    const prev = baseGroups.get(key) ?? { bytes: 0, gzipBytes: 0 };
    baseGroups.set(key, { bytes: prev.bytes + f.bytes, gzipBytes: prev.gzipBytes + f.gzipBytes });
  }

  const currGroups = new Map<string, { bytes: number; gzipBytes: number }>();
  for (let i = 0; i < currentInventory.length; i += 1) {
    const f = currentInventory[i]!;
    const key = normalizeArtifactGroupKey(f.relativePath);
    const prev = currGroups.get(key) ?? { bytes: 0, gzipBytes: 0 };
    currGroups.set(key, { bytes: prev.bytes + f.bytes, gzipBytes: prev.gzipBytes + f.gzipBytes });
  }

  const allKeys = [...new Set([...baseGroups.keys(), ...currGroups.keys()])].sort(compareCodePoint);
  const chunks: ChunkDeltaEntry[] = allKeys.map((group) => {
    const b = baseGroups.get(group);
    const c = currGroups.get(group);
    return {
      group,
      baselineBytes: b !== undefined ? b.bytes : null,
      currentBytes: c !== undefined ? c.bytes : null,
      deltaBytes: b !== undefined && c !== undefined ? c.bytes - b.bytes : null,
      baselineGzipBytes: b !== undefined ? b.gzipBytes : null,
      currentGzipBytes: c !== undefined ? c.gzipBytes : null,
      deltaGzipBytes: b !== undefined && c !== undefined ? c.gzipBytes - b.gzipBytes : null,
    };
  });

  const deltaTotalRawBytes = currentTotalRawBytes - base.totalRawBytes;
  const deltaTotalGzipBytes = currentTotalGzipBytes - base.totalGzipBytes;

  return {
    baselinePath: base.baselinePath,
    baselineVersionTag: base.versionTag,
    baselineTotalRawBytes: base.totalRawBytes,
    baselineTotalGzipBytes: base.totalGzipBytes,
    deltaTotalRawBytes,
    deltaTotalGzipBytes,
    deltaTotalRawPct: roundPct(deltaTotalRawBytes, base.totalRawBytes),
    deltaTotalGzipPct: roundPct(deltaTotalGzipBytes, base.totalGzipBytes),
    chunks,
  };
}

function normalizeAndValidateInventory(rawInventory: readonly ArtifactEntry[]): ArtifactEntry[] {
  const normalized: ArtifactEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawInventory.length; i += 1) {
    const item = rawInventory[i]!;
    const relPath =
      typeof item?.relativePath === 'string' ? item.relativePath.trim().replace(/\\/g, '/') : '';
    if (relPath.length === 0) {
      throw new Error(`Invalid inventory entry at index ${i}: relativePath must be non-empty`);
    }
    if (
      typeof item.bytes !== 'number' ||
      !Number.isSafeInteger(item.bytes) ||
      item.bytes < 0 ||
      typeof item.gzipBytes !== 'number' ||
      !Number.isSafeInteger(item.gzipBytes) ||
      item.gzipBytes < 0
    ) {
      throw new Error(
        `Invalid inventory entry "${relPath}": bytes and gzipBytes must be non-negative safe integers`,
      );
    }
    if (seen.has(relPath)) {
      throw new Error(`Invalid inventory: duplicate relativePath "${relPath}"`);
    }
    seen.add(relPath);
    normalized.push({
      relativePath: relPath,
      bytes: item.bytes,
      gzipBytes: item.gzipBytes,
      sha256: item.sha256,
    });
  }
  return normalized;
}

function isDirectJsChunkWithPrefix(relativePath: string, prefix: string): boolean {
  if (!relativePath.startsWith(prefix)) {
    return false;
  }
  const rest = relativePath.slice(prefix.length);
  return /^[^/]+\.m?js$/i.test(rest);
}

export function evaluateBundleBudget(options: EvaluateBundleBudgetOptions): BundleBudgetReport {
  if (typeof options.distDir !== 'string' || options.distDir.trim().length === 0) {
    throw new Error('Invalid distDir: expected non-empty directory path');
  }
  if (options.baselinePath !== undefined && options.preloadedBaseline !== undefined) {
    throw new Error('Cannot specify both baselinePath and preloadedBaseline');
  }
  if (options.baselinePath !== undefined && options.baselinePath.trim().length === 0) {
    throw new Error('Invalid baselinePath: expected non-empty file path');
  }
  if (options.zipPath !== undefined && options.zipPath.trim().length === 0) {
    throw new Error('Invalid zipPath: expected non-empty ZIP archive path');
  }
  const resolvedDistDir = resolve(options.distDir.trim());
  const limits = resolveBundleBudgetLimits(options.limits);

  let inventory: readonly ArtifactEntry[];
  if (options.inventory !== undefined) {
    inventory = normalizeAndValidateInventory(options.inventory);
  } else {
    if (!existsSync(resolvedDistDir)) {
      throw new Error(`Built dist directory not found: ${resolvedDistDir}`);
    }
    const distLstat = lstatSync(resolvedDistDir);
    if (distLstat.isSymbolicLink() || !distLstat.isDirectory()) {
      throw new Error(
        `Built dist directory must be a real directory (not a symlink or file): ${resolvedDistDir}`,
      );
    }
    const unsupported: string[] = [];
    inventory = collectDirectoryInventory(resolvedDistDir, {
      computeGzip: true,
      onUnsupportedEntry: (relPath, kind) => {
        unsupported.push(`${kind}:${relPath}`);
      },
    });
    if (unsupported.length > 0) {
      throw new Error(
        `Refusing unsupported symlink/special entries inside distDir (${resolvedDistDir}): ${unsupported.join(', ')}`,
      );
    }
  }

  let resolvedZipPath: string | null = null;
  let zipBytes: number | null = null;
  if (options.zipBytes !== undefined) {
    if (!Number.isSafeInteger(options.zipBytes) || options.zipBytes < 0) {
      throw new Error(`Invalid zipBytes=${String(options.zipBytes)}: expected non-negative safe integer`);
    }
    zipBytes = options.zipBytes;
    resolvedZipPath = options.zipPath !== undefined ? resolve(options.zipPath.trim()) : null;
  } else if (options.zipPath !== undefined) {
    resolvedZipPath = resolve(options.zipPath.trim());
    if (!existsSync(resolvedZipPath)) {
      throw new Error(`ZIP archive not found for budget check: ${resolvedZipPath}`);
    }
    const zipLstat = lstatSync(resolvedZipPath);
    if (zipLstat.isSymbolicLink() || !zipLstat.isFile()) {
      throw new Error(`ZIP archive path must be a regular file: ${resolvedZipPath}`);
    }
    zipBytes = zipLstat.size;
  }

  let totalRawBytes = 0;
  let totalGzipBytes = 0;
  let largestJsChunk: { readonly path: string; readonly bytes: number; readonly gzipBytes: number } | null =
    null;
  let phaserTotalBytes = 0;
  let phaserTotalGzipBytes = 0;
  let phaserChunkCount = 0;
  let primaryPhaserPath: string | null = null;
  let primaryPhaserBytes = -1;
  let indexHtmlBytes: number | null = null;

  for (let i = 0; i < inventory.length; i += 1) {
    const entry = inventory[i]!;
    totalRawBytes += entry.bytes;
    totalGzipBytes += entry.gzipBytes;

    if (entry.relativePath === 'index.html') {
      indexHtmlBytes = entry.bytes;
    }
    if (/\.m?js$/i.test(entry.relativePath)) {
      if (largestJsChunk === null || entry.bytes > largestJsChunk.bytes) {
        largestJsChunk = {
          path: entry.relativePath,
          bytes: entry.bytes,
          gzipBytes: entry.gzipBytes,
        };
      }
    }
    if (isDirectJsChunkWithPrefix(entry.relativePath, 'assets/phaser-engine-')) {
      phaserChunkCount += 1;
      phaserTotalBytes += entry.bytes;
      phaserTotalGzipBytes += entry.gzipBytes;
      if (entry.bytes > primaryPhaserBytes) {
        primaryPhaserBytes = entry.bytes;
        primaryPhaserPath = entry.relativePath;
      }
    }
  }

  const phaserChunk =
    phaserChunkCount > 0 && primaryPhaserPath !== null
      ? {
          path:
            phaserChunkCount === 1
              ? primaryPhaserPath
              : `${primaryPhaserPath} (+${phaserChunkCount - 1} more)`,
          bytes: phaserTotalBytes,
          gzipBytes: phaserTotalGzipBytes,
          chunkCount: phaserChunkCount,
        }
      : null;

  const checks: BudgetCheckItem[] = [];
  const violations: string[] = [];

  const pushCheck = (item: BudgetCheckItem): void => {
    checks.push(item);
    if (!item.ok) {
      violations.push(item.detail);
    }
  };

  const totalRawOk = totalRawBytes <= limits.maxTotalRawBytes;
  pushCheck({
    id: 'total-raw',
    label: 'dist/ total raw bytes',
    ok: totalRawOk,
    actual: totalRawBytes,
    limit: limits.maxTotalRawBytes,
    unit: 'bytes',
    detail: totalRawOk
      ? `dist/ total raw size ${totalRawBytes} B within budget ${limits.maxTotalRawBytes} B (${limits.maxTotalRawBytes - totalRawBytes} B headroom)`
      : `dist/ total raw size ${totalRawBytes} B exceeds budget ${limits.maxTotalRawBytes} B (+${totalRawBytes - limits.maxTotalRawBytes} B)`,
  });

  const totalGzipOk = totalGzipBytes <= limits.maxTotalGzipBytes;
  pushCheck({
    id: 'total-gzip',
    label: 'dist/ total gzip (L9) bytes',
    ok: totalGzipOk,
    actual: totalGzipBytes,
    limit: limits.maxTotalGzipBytes,
    unit: 'bytes',
    detail: totalGzipOk
      ? `dist/ total gzip size ${totalGzipBytes} B within budget ${limits.maxTotalGzipBytes} B (${limits.maxTotalGzipBytes - totalGzipBytes} B headroom)`
      : `dist/ total gzip size ${totalGzipBytes} B exceeds budget ${limits.maxTotalGzipBytes} B (+${totalGzipBytes - limits.maxTotalGzipBytes} B)`,
  });

  const largestJsBytes = largestJsChunk?.bytes ?? 0;
  const largestJsOk = largestJsChunk !== null && largestJsBytes <= limits.maxSingleJsChunkBytes;
  pushCheck({
    id: 'largest-js-chunk',
    label: `largest JS chunk (${largestJsChunk?.path ?? 'none'})`,
    ok: largestJsOk,
    actual: largestJsBytes,
    limit: limits.maxSingleJsChunkBytes,
    unit: 'bytes',
    detail:
      largestJsChunk === null
        ? 'No built JS chunk found in dist inventory'
        : largestJsOk
          ? `Largest JS chunk "${largestJsChunk.path}" (${largestJsBytes} B) within budget ${limits.maxSingleJsChunkBytes} B (${limits.maxSingleJsChunkBytes - largestJsBytes} B headroom)`
          : `Largest JS chunk "${largestJsChunk.path}" (${largestJsBytes} B) exceeds budget ${limits.maxSingleJsChunkBytes} B (+${largestJsBytes - limits.maxSingleJsChunkBytes} B)`,
  });

  const phaserOk = phaserChunk !== null && phaserChunk.bytes <= limits.maxPhaserChunkBytes;
  pushCheck({
    id: 'phaser-engine-chunk',
    label: `phaser-engine chunk (${phaserChunk?.path ?? 'missing'})`,
    ok: phaserOk,
    actual: phaserChunk?.bytes ?? 0,
    limit: limits.maxPhaserChunkBytes,
    unit: 'bytes',
    detail:
      phaserChunk === null
        ? 'Missing required phaser-engine JS chunk under assets/phaser-engine-*.js'
        : phaserOk
          ? `Phaser engine chunk "${phaserChunk.path}" (${phaserChunk.bytes} B) within slim budget ${limits.maxPhaserChunkBytes} B (${limits.maxPhaserChunkBytes - phaserChunk.bytes} B headroom)`
          : `Phaser engine chunk "${phaserChunk.path}" (${phaserChunk.bytes} B across ${phaserChunk.chunkCount} file(s)) exceeds slim budget ${limits.maxPhaserChunkBytes} B (+${phaserChunk.bytes - limits.maxPhaserChunkBytes} B; possible full Phaser regression)`,
  });

  const indexHtmlOk = indexHtmlBytes !== null && indexHtmlBytes <= limits.maxIndexHtmlBytes;
  pushCheck({
    id: 'index-html',
    label: 'index.html raw bytes',
    ok: indexHtmlOk,
    actual: indexHtmlBytes ?? 0,
    limit: limits.maxIndexHtmlBytes,
    unit: 'bytes',
    detail:
      indexHtmlBytes === null
        ? 'Missing index.html in dist inventory'
        : indexHtmlOk
          ? `index.html (${indexHtmlBytes} B) within budget ${limits.maxIndexHtmlBytes} B (${limits.maxIndexHtmlBytes - indexHtmlBytes} B headroom)`
          : `index.html (${indexHtmlBytes} B) exceeds budget ${limits.maxIndexHtmlBytes} B (+${indexHtmlBytes - limits.maxIndexHtmlBytes} B)`,
  });

  const missingPrefixes = limits.requiredChunkPrefixes.filter(
    (prefix) => !inventory.some((entry) => isDirectJsChunkWithPrefix(entry.relativePath, prefix)),
  );
  const requiredChunksOk = missingPrefixes.length === 0;
  pushCheck({
    id: 'required-chunks',
    label: 'required code-splitting chunk groups',
    ok: requiredChunksOk,
    actual: limits.requiredChunkPrefixes.length - missingPrefixes.length,
    limit: limits.requiredChunkPrefixes.length,
    unit: 'count',
    detail: requiredChunksOk
      ? `All ${limits.requiredChunkPrefixes.length} required code-splitting JS chunk groups present`
      : `Missing required code-splitting JS chunk group(s): ${missingPrefixes.join(', ')}`,
  });

  if (zipBytes !== null) {
    const zipOk = zipBytes <= limits.maxZipBytes;
    pushCheck({
      id: 'zip-archive',
      label: 'playable .zip archive bytes',
      ok: zipOk,
      actual: zipBytes,
      limit: limits.maxZipBytes,
      unit: 'bytes',
      detail: zipOk
        ? `Playable ZIP archive (${zipBytes} B) within budget ${limits.maxZipBytes} B (${limits.maxZipBytes - zipBytes} B headroom)`
        : `Playable ZIP archive (${zipBytes} B) exceeds budget ${limits.maxZipBytes} B (+${zipBytes - limits.maxZipBytes} B)`,
    });
  }

  const resolvedBaselineDoc =
    options.preloadedBaseline !== undefined
      ? validatePreloadedBaseline(options.preloadedBaseline)
      : options.baselinePath !== undefined
        ? readBaselineBuildInfo(options.baselinePath)
        : null;
  const baseline =
    resolvedBaselineDoc !== null
      ? compareAgainstBaseline(resolvedBaselineDoc, inventory, totalRawBytes, totalGzipBytes)
      : null;

  return {
    schemaVersion: 1,
    ok: violations.length === 0,
    distDir: resolvedDistDir,
    zipPath: resolvedZipPath,
    limits,
    totalFiles: inventory.length,
    totalRawBytes,
    totalGzipBytes,
    zipBytes,
    largestJsChunk,
    phaserChunk,
    indexHtmlBytes,
    checks,
    baseline,
    violations,
  };
}

function formatKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function formatSignedBytes(delta: number): string {
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta} B (${sign}${(delta / 1024).toFixed(1)} KiB)`;
}

export function formatBundleBaselineLines(
  baseline: BundleBaselineComparison,
  indent = '    ',
): string[] {
  const rawPct =
    baseline.deltaTotalRawPct !== null
      ? ` (${baseline.deltaTotalRawPct >= 0 ? '+' : ''}${baseline.deltaTotalRawPct}%)`
      : '';
  const gzPct =
    baseline.deltaTotalGzipPct !== null
      ? ` (${baseline.deltaTotalGzipPct >= 0 ? '+' : ''}${baseline.deltaTotalGzipPct}%)`
      : '';
  const lines: string[] = [
    `${indent}total raw:  ${formatSignedBytes(baseline.deltaTotalRawBytes)}${rawPct}`,
    `${indent}total gzip: ${formatSignedBytes(baseline.deltaTotalGzipBytes)}${gzPct}`,
  ];
  for (let i = 0; i < baseline.chunks.length; i += 1) {
    const ch = baseline.chunks[i]!;
    const deltaStr =
      ch.deltaBytes !== null
        ? formatSignedBytes(ch.deltaBytes)
        : ch.currentBytes !== null
          ? `NEW (${ch.currentBytes} B)`
          : `REMOVED (was ${ch.baselineBytes ?? 0} B)`;
    lines.push(`${indent}- ${ch.group}: ${deltaStr}`);
  }
  return lines;
}

export function formatBundleBudgetReport(report: BundleBudgetReport): string {
  const lines: string[] = [];
  lines.push(`[Ashtide Bundle Budget] ${report.ok ? 'PASS' : 'FAIL'}`);
  lines.push(`  distDir: ${report.distDir} (${report.totalFiles} files)`);
  if (report.zipPath !== null && report.zipBytes !== null) {
    lines.push(`  zipPath: ${report.zipPath} (${report.zipBytes} B / ${formatKiB(report.zipBytes)})`);
  }
  lines.push('');
  for (let i = 0; i < report.checks.length; i += 1) {
    const c = report.checks[i]!;
    const tag = c.ok ? '[PASS]' : '[FAIL]';
    const metric =
      c.unit === 'bytes'
        ? `${c.actual} B (${formatKiB(c.actual)}) / limit ${c.limit} B (${formatKiB(c.limit)})`
        : `${c.actual}/${c.limit}`;
    lines.push(`  ${tag} ${c.label}: ${metric}`);
  }
  if (report.baseline !== null) {
    const b = report.baseline;
    lines.push('');
    lines.push(`  Baseline diff (${b.baselineVersionTag ?? b.baselinePath}):`);
    lines.push(...formatBundleBaselineLines(b, '    '));
  }
  if (report.violations.length > 0) {
    lines.push('');
    lines.push(`  Violations (${report.violations.length}):`);
    for (let i = 0; i < report.violations.length; i += 1) {
      lines.push(`    ! ${report.violations[i]!}`);
    }
  }
  return lines.join('\n');
}

export function formatBudgetCliUsage(): string {
  return [
    'Ashtide Release Bundle Size Budget & Baseline Diff Guard',
    '',
    'Usage:',
    '  node tools/release/budget.ts [options]',
    '',
    'Options:',
    '  --dir=<path>               Built dist directory (default: dist)',
    '  --zip=<path>               Optional playable .zip archive to check against maxZipBytes',
    '  --baseline=<path>          Optional baseline build-info.json for chunk & total byte delta',
    `  --max-raw=<bytes>          Override max total raw bytes (default: ${DEFAULT_BUNDLE_BUDGET_LIMITS.maxTotalRawBytes})`,
    `  --max-gzip=<bytes>         Override max total gzip bytes (default: ${DEFAULT_BUNDLE_BUDGET_LIMITS.maxTotalGzipBytes})`,
    `  --max-chunk=<bytes>        Override max single JS chunk bytes (default: ${DEFAULT_BUNDLE_BUDGET_LIMITS.maxSingleJsChunkBytes})`,
    `  --max-phaser=<bytes>       Override max phaser-engine chunk bytes (default: ${DEFAULT_BUNDLE_BUDGET_LIMITS.maxPhaserChunkBytes})`,
    `  --max-html=<bytes>         Override max index.html bytes (default: ${DEFAULT_BUNDLE_BUDGET_LIMITS.maxIndexHtmlBytes})`,
    `  --max-zip=<bytes>          Override max playable .zip bytes (default: ${DEFAULT_BUNDLE_BUDGET_LIMITS.maxZipBytes})`,
    `  --precompress              Use precompressed .zip budget (${DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES} B) when checking --precompress archives`,
    '  --json                     Emit structured JSON report to stdout',
    '  --help, -h                 Show this message',
  ].join('\n');
}

export function parseBudgetCliArgs(argv: readonly string[]): ParsedBudgetCliArgs {
  let help = false;
  let json = false;
  let precompress = false;
  let distDir = 'dist';
  let zipPath: string | undefined;
  let baselinePath: string | undefined;
  let maxTotalRawBytes: number | undefined;
  let maxTotalGzipBytes: number | undefined;
  let maxSingleJsChunkBytes: number | undefined;
  let maxPhaserChunkBytes: number | undefined;
  let maxIndexHtmlBytes: number | undefined;
  let maxZipBytes: number | undefined;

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
    if (arg === '--precompress') {
      precompress = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const rawValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = (): string => {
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

    const consumePositiveInt = (): number => {
      const val = consumeValue();
      if (!/^\d+$/.test(val)) {
        throw new Error(`Invalid ${flag}="${val}": expected positive integer`);
      }
      const parsed = Number(val);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid ${flag}="${val}": expected positive integer`);
      }
      return parsed;
    };

    switch (flag) {
      case '--dir':
        distDir = consumeValue();
        break;
      case '--zip':
        zipPath = consumeValue();
        break;
      case '--baseline':
        baselinePath = consumeValue();
        break;
      case '--max-raw':
        maxTotalRawBytes = consumePositiveInt();
        break;
      case '--max-gzip':
        maxTotalGzipBytes = consumePositiveInt();
        break;
      case '--max-chunk':
        maxSingleJsChunkBytes = consumePositiveInt();
        break;
      case '--max-phaser':
        maxPhaserChunkBytes = consumePositiveInt();
        break;
      case '--max-html':
        maxIndexHtmlBytes = consumePositiveInt();
        break;
      case '--max-zip':
        maxZipBytes = consumePositiveInt();
        break;
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    help,
    json,
    precompress,
    distDir,
    ...(zipPath !== undefined ? { zipPath } : {}),
    ...(baselinePath !== undefined ? { baselinePath } : {}),
    ...(maxTotalRawBytes !== undefined ? { maxTotalRawBytes } : {}),
    ...(maxTotalGzipBytes !== undefined ? { maxTotalGzipBytes } : {}),
    ...(maxSingleJsChunkBytes !== undefined ? { maxSingleJsChunkBytes } : {}),
    ...(maxPhaserChunkBytes !== undefined ? { maxPhaserChunkBytes } : {}),
    ...(maxIndexHtmlBytes !== undefined ? { maxIndexHtmlBytes } : {}),
    ...(maxZipBytes !== undefined ? { maxZipBytes } : {}),
  };
}

export function runBudgetCli(argv: readonly string[], projectRoot = process.cwd()): number {
  const wantsJson = argv.includes('--json');
  const resolvedRoot = resolve(projectRoot);
  try {
    const args = parseBudgetCliArgs(argv);
    if (args.help) {
      console.log(formatBudgetCliUsage());
      return 0;
    }

    const resolveArgPath = (p: string): string => resolve(resolvedRoot, p);
    const report = evaluateBundleBudget({
      distDir: resolveArgPath(args.distDir),
      ...(args.zipPath !== undefined ? { zipPath: resolveArgPath(args.zipPath) } : {}),
      ...(args.baselinePath !== undefined ? { baselinePath: resolveArgPath(args.baselinePath) } : {}),
      limits: {
        ...(args.maxTotalRawBytes !== undefined ? { maxTotalRawBytes: args.maxTotalRawBytes } : {}),
        ...(args.maxTotalGzipBytes !== undefined ? { maxTotalGzipBytes: args.maxTotalGzipBytes } : {}),
        ...(args.maxSingleJsChunkBytes !== undefined
          ? { maxSingleJsChunkBytes: args.maxSingleJsChunkBytes }
          : {}),
        ...(args.maxPhaserChunkBytes !== undefined
          ? { maxPhaserChunkBytes: args.maxPhaserChunkBytes }
          : {}),
        ...(args.maxIndexHtmlBytes !== undefined ? { maxIndexHtmlBytes: args.maxIndexHtmlBytes } : {}),
        ...(args.maxZipBytes !== undefined
          ? { maxZipBytes: args.maxZipBytes }
          : args.precompress
            ? { maxZipBytes: DEFAULT_PRECOMPRESSED_MAX_ZIP_BYTES }
            : {}),
      },
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else if (report.ok) {
      console.log(formatBundleBudgetReport(report));
    } else {
      console.error(formatBundleBudgetReport(report));
    }

    return report.ok ? 0 : 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (wantsJson) {
      console.log(
        JSON.stringify({ schemaVersion: 1, ok: false, violations: [message] }, null, 2),
      );
    } else {
      console.error(`[Ashtide Bundle Budget] FAIL\n  ! ${message}`);
    }
    return 1;
  }
}

function isExecutedDirectly(): boolean {
  if (process.argv[1] === undefined) {
    return false;
  }
  const entry = resolve(process.argv[1]);
  const self = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32'
    ? entry.toLowerCase() === self.toLowerCase()
    : entry === self;
}

if (isExecutedDirectly()) {
  process.exitCode = runBudgetCli(process.argv.slice(2));
}
