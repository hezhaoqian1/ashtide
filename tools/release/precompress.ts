/// <reference path="./node-env.d.ts" />
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import {
  brotliCompressSync,
  brotliDecompressSync,
  constants as zlibConstants,
  gunzipSync,
  gzipSync,
  inflateRawSync,
} from 'node:zlib';
import { buildGzipCacheKey, compareCodePoint } from './repro.ts';
import { crc32, normalizeZipEntryPath } from './zip.ts';

export type PrecompressEncoding = 'br' | 'gzip';

export const PRECOMPRESS_GZIP_LEVEL = 9;
export const PRECOMPRESS_BROTLI_QUALITY = 11;
export const DEFAULT_PRECOMPRESS_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export const PRECOMPRESS_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.txt',
  '.xml',
  '.wasm',
]);

export interface PrecompressedSidecarEntry {
  readonly path: string;
  readonly sourcePath: string;
  readonly encoding: PrecompressEncoding;
  readonly bytes: number;
  readonly sha256: string;
}

export interface GeneratedSidecar extends PrecompressedSidecarEntry {
  readonly data: Uint8Array;
}

export interface PrecompressSummary {
  readonly enabled: boolean;
  readonly sidecars: readonly PrecompressedSidecarEntry[];
  readonly totalGzipSidecarBytes: number;
  readonly totalBrotliSidecarBytes: number;
  readonly skippedCount: number;
  readonly gzipReusedCount?: number;
}

export interface PrecompressInputEntry {
  readonly relativePath: string;
  readonly data: Uint8Array;
  readonly sha256?: string;
}

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

export interface GeneratePrecompressedSidecarsOptions {
  readonly gzipLevel?: number;
  readonly brotliQuality?: number;
  readonly reuseGzipBuffers?: ReadonlyMap<string, Uint8Array>;
}

export interface GeneratePrecompressedSidecarsResult {
  readonly sidecars: readonly GeneratedSidecar[];
  readonly gzipByteLengths: ReadonlyMap<string, number>;
  readonly totalGzipSidecarBytes: number;
  readonly totalBrotliSidecarBytes: number;
  readonly skippedCount: number;
  readonly gzipReusedCount: number;
}

export interface SidecarPayloadVerificationResult {
  readonly ok: boolean;
  readonly decompressedBytes?: number;
  readonly actualSha256?: string;
  readonly error?: string;
}

function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function isPrecompressiblePath(relativePath: string): boolean {
  const ext = extname(relativePath).toLowerCase();
  return PRECOMPRESS_EXTENSIONS.has(ext);
}

export function sidecarSuffixForEncoding(encoding: PrecompressEncoding): '.br' | '.gz' {
  return encoding === 'br' ? '.br' : '.gz';
}

function normalizeDeterministicGzipHeader(compressed: Uint8Array): Uint8Array {
  const normalized = new Uint8Array(compressed.byteLength);
  normalized.set(compressed);
  if (normalized.byteLength >= 10 && normalized[0] === 0x1f && normalized[1] === 0x8b) {
    normalized[4] = 0x00;
    normalized[5] = 0x00;
    normalized[6] = 0x00;
    normalized[7] = 0x00;
    normalized[9] = 0xff;
  }
  return normalized;
}

function isReusableL9GzipBuffer(candidate: Uint8Array, rawData: Uint8Array): boolean {
  if (candidate.byteLength < 20) {
    return false;
  }
  if (
    candidate[0] !== 0x1f ||
    candidate[1] !== 0x8b ||
    candidate[2] !== 0x08 ||
    candidate[3] !== 0x00 ||
    candidate[8] !== 0x02
  ) {
    return false;
  }
  const len = candidate.byteLength;
  const trailerCrc =
    (candidate[len - 8]! |
      (candidate[len - 7]! << 8) |
      (candidate[len - 6]! << 16) |
      (candidate[len - 5]! << 24)) >>>
    0;
  const trailerIsize =
    (candidate[len - 4]! |
      (candidate[len - 3]! << 8) |
      (candidate[len - 2]! << 16) |
      (candidate[len - 1]! << 24)) >>>
    0;
  if (trailerIsize !== (rawData.byteLength >>> 0) || trailerCrc !== crc32(rawData)) {
    return false;
  }
  const deflateBody = candidate.subarray(10, len - 8);
  try {
    const { buffer: inflated, engine } = inflateRawSync(deflateBody, {
      maxOutputLength: rawData.byteLength + 1,
      info: true,
    });
    if (engine.bytesWritten !== deflateBody.byteLength) {
      return false;
    }
    if (inflated.byteLength !== rawData.byteLength) {
      return false;
    }
    return Buffer.compare(inflated, rawData) === 0;
  } catch {
    return false;
  }
}

/**
 * Produces RFC 1952 GZIP output with mtime bytes [4..7] zeroed and OS byte [9]
 * normalized to 0xFF (unknown), ensuring byte-for-byte determinism across Windows,
 * Linux, and macOS builds.
 */
export function compressDeterministicGzip(
  raw: Uint8Array,
  level = PRECOMPRESS_GZIP_LEVEL,
): Uint8Array {
  if (!Number.isInteger(level) || level < 1 || level > 9) {
    throw new Error(`Invalid gzip level=${String(level)}: expected integer in [1, 9]`);
  }
  return normalizeDeterministicGzipHeader(gzipSync(raw, { level }));
}

/**
 * Produces deterministic Brotli output (no timestamp or OS header fields in RFC 7932).
 * Uses TEXT mode for UTF-8 assets (.js/.html/.css/.svg/.json/.txt/.xml) and GENERIC
 * mode for binary .wasm payloads.
 */
export function compressDeterministicBrotli(
  raw: Uint8Array,
  relativePath: string,
  quality = PRECOMPRESS_BROTLI_QUALITY,
): Uint8Array {
  if (!Number.isInteger(quality) || quality < 0 || quality > 11) {
    throw new Error(`Invalid brotli quality=${String(quality)}: expected integer in [0, 11]`);
  }
  const ext = extname(relativePath).toLowerCase();
  const mode =
    ext === '.wasm'
      ? zlibConstants.BROTLI_MODE_GENERIC
      : zlibConstants.BROTLI_MODE_TEXT;

  const compressed = brotliCompressSync(raw, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: quality,
      [zlibConstants.BROTLI_PARAM_MODE]: mode,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
    },
  });
  const out = new Uint8Array(compressed.byteLength);
  out.set(compressed);
  return out;
}

export function generatePrecompressedSidecars(
  entries: readonly PrecompressInputEntry[],
  options: GeneratePrecompressedSidecarsOptions = {},
): GeneratePrecompressedSidecarsResult {
  const gzipLevel = options.gzipLevel ?? PRECOMPRESS_GZIP_LEVEL;
  const brotliQuality = options.brotliQuality ?? PRECOMPRESS_BROTLI_QUALITY;
  if (!Number.isInteger(gzipLevel) || gzipLevel < 1 || gzipLevel > 9) {
    throw new Error(`Invalid gzip level=${String(gzipLevel)}: expected integer in [1, 9]`);
  }
  if (!Number.isInteger(brotliQuality) || brotliQuality < 0 || brotliQuality > 11) {
    throw new Error(`Invalid brotli quality=${String(brotliQuality)}: expected integer in [0, 11]`);
  }

  const existingLower = new Set<string>();
  const existingDirs = new Map<string, string>();
  const normalizedInputs: PrecompressInputEntry[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i]!;
    let relPath: string;
    try {
      relPath = normalizeZipEntryPath(item.relativePath);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`Unsafe input path for precompression: "${item.relativePath}" (${detail})`);
    }
    const segments = relPath.split('/');
    const foldKey = relPath.toLowerCase();
    if (existingLower.has(foldKey) || existingDirs.has(foldKey)) {
      throw new Error(`Duplicate or colliding input path for precompression: "${relPath}"`);
    }
    for (let s = 1; s < segments.length; s += 1) {
      const dirPrefix = segments.slice(0, s).join('/');
      const dirKey = dirPrefix.toLowerCase();
      if (existingLower.has(dirKey)) {
        throw new Error(`Input path "${relPath}" collides with file "${dirKey}"`);
      }
      const prevDir = existingDirs.get(dirKey);
      if (prevDir !== undefined && prevDir !== dirPrefix) {
        throw new Error(
          `Case-colliding directory path "${dirPrefix}" conflicts with "${prevDir}" for precompression`,
        );
      }
      existingDirs.set(dirKey, dirPrefix);
    }
    existingLower.add(foldKey);
    normalizedInputs.push({
      relativePath: relPath,
      data: item.data,
      ...(item.sha256 !== undefined ? { sha256: item.sha256 } : {}),
    });
  }

  normalizedInputs.sort((a, b) => compareCodePoint(a.relativePath, b.relativePath));

  const sidecars: GeneratedSidecar[] = [];
  const gzipByteLengths = new Map<string, number>();
  const emittedLower = new Set<string>();
  const reuseGzipBuffers =
    gzipLevel === PRECOMPRESS_GZIP_LEVEL ? options.reuseGzipBuffers : undefined;
  let totalGzipSidecarBytes = 0;
  let totalBrotliSidecarBytes = 0;
  let skippedCount = 0;
  let gzipReusedCount = 0;

  for (let i = 0; i < normalizedInputs.length; i += 1) {
    const item = normalizedInputs[i]!;
    if (!isPrecompressiblePath(item.relativePath) || item.data.byteLength === 0) {
      skippedCount += 2;
      continue;
    }

    const gzPath = `${item.relativePath}.gz`;
    const brPath = `${item.relativePath}.br`;
    const gzFold = gzPath.toLowerCase();
    const brFold = brPath.toLowerCase();
    if (
      existingLower.has(gzFold) ||
      existingDirs.has(gzFold) ||
      emittedLower.has(gzFold)
    ) {
      throw new Error(
        `Precompressed sidecar "${gzPath}" collides with an existing artifact or directory in dist`,
      );
    }
    if (
      existingLower.has(brFold) ||
      existingDirs.has(brFold) ||
      emittedLower.has(brFold)
    ) {
      throw new Error(
        `Precompressed sidecar "${brPath}" collides with an existing artifact or directory in dist`,
      );
    }

    let gzData: Uint8Array;
    let cachedGz: Uint8Array | undefined;
    if (reuseGzipBuffers !== undefined) {
      const rawSha256 =
        item.sha256 !== undefined && SHA256_HEX_REGEX.test(item.sha256)
          ? item.sha256.toLowerCase()
          : sha256Hex(item.data);
      cachedGz = reuseGzipBuffers.get(buildGzipCacheKey(item.relativePath, rawSha256));
    }
    if (cachedGz !== undefined && isReusableL9GzipBuffer(cachedGz, item.data)) {
      gzData = normalizeDeterministicGzipHeader(cachedGz);
      gzipReusedCount += 1;
    } else {
      gzData = compressDeterministicGzip(item.data, gzipLevel);
    }
    gzipByteLengths.set(item.relativePath, gzData.byteLength);
    if (gzData.byteLength < item.data.byteLength) {
      emittedLower.add(gzPath.toLowerCase());
      totalGzipSidecarBytes += gzData.byteLength;
      sidecars.push({
        path: gzPath,
        sourcePath: item.relativePath,
        encoding: 'gzip',
        bytes: gzData.byteLength,
        sha256: sha256Hex(gzData),
        data: gzData,
      });
    } else {
      skippedCount += 1;
    }

    const brData = compressDeterministicBrotli(item.data, item.relativePath, brotliQuality);
    if (brData.byteLength < item.data.byteLength) {
      emittedLower.add(brPath.toLowerCase());
      totalBrotliSidecarBytes += brData.byteLength;
      sidecars.push({
        path: brPath,
        sourcePath: item.relativePath,
        encoding: 'br',
        bytes: brData.byteLength,
        sha256: sha256Hex(brData),
        data: brData,
      });
    } else {
      skippedCount += 1;
    }
  }

  sidecars.sort((a, b) => compareCodePoint(a.path, b.path));

  return {
    sidecars,
    gzipByteLengths,
    totalGzipSidecarBytes,
    totalBrotliSidecarBytes,
    skippedCount,
    gzipReusedCount,
  };
}

export function verifyPrecompressedSidecarPayload(params: {
  readonly encoding: PrecompressEncoding;
  readonly compressed: Uint8Array;
  readonly expectedSourceSha256: string;
  readonly expectedSourceBytes?: number;
  readonly maxOutputLength?: number;
}): SidecarPayloadVerificationResult {
  if (params.encoding !== 'br' && params.encoding !== 'gzip') {
    return { ok: false, error: `Unsupported sidecar encoding: ${String(params.encoding)}` };
  }
  if (!(params.compressed instanceof Uint8Array)) {
    return { ok: false, error: 'Invalid compressed payload: expected Uint8Array' };
  }
  if (
    typeof params.expectedSourceSha256 !== 'string' ||
    !SHA256_HEX_REGEX.test(params.expectedSourceSha256)
  ) {
    return {
      ok: false,
      error: `Invalid expectedSourceSha256: expected 64-char hex digest`,
    };
  }
  if (
    params.expectedSourceBytes !== undefined &&
    (typeof params.expectedSourceBytes !== 'number' ||
      !Number.isSafeInteger(params.expectedSourceBytes) ||
      params.expectedSourceBytes < 0)
  ) {
    return {
      ok: false,
      error: `Invalid expectedSourceBytes: ${String(params.expectedSourceBytes)}`,
    };
  }
  const derivedMaxOutput =
    params.expectedSourceBytes !== undefined
      ? params.expectedSourceBytes >= DEFAULT_PRECOMPRESS_MAX_OUTPUT_BYTES
        ? DEFAULT_PRECOMPRESS_MAX_OUTPUT_BYTES
        : Math.max(
            1024,
            Math.min(DEFAULT_PRECOMPRESS_MAX_OUTPUT_BYTES, params.expectedSourceBytes + 1024),
          )
      : DEFAULT_PRECOMPRESS_MAX_OUTPUT_BYTES;
  const maxOutputLength = params.maxOutputLength ?? derivedMaxOutput;
  if (
    typeof maxOutputLength !== 'number' ||
    !Number.isSafeInteger(maxOutputLength) ||
    maxOutputLength < 1
  ) {
    return { ok: false, error: `Invalid maxOutputLength: ${String(maxOutputLength)}` };
  }

  if (params.compressed.byteLength === 0) {
    return {
      ok: false,
      error: `Invalid ${params.encoding} sidecar: compressed payload is empty`,
    };
  }
  if (params.encoding === 'gzip' && params.compressed.byteLength < 20) {
    return {
      ok: false,
      error: `Invalid gzip sidecar: compressed payload too short (${params.compressed.byteLength} B < 20 B minimum)`,
    };
  }

  let decompressed: Uint8Array;
  let bytesConsumed: number;
  try {
    const result =
      params.encoding === 'br'
        ? brotliDecompressSync(params.compressed, { maxOutputLength, info: true })
        : gunzipSync(params.compressed, { maxOutputLength, info: true });
    decompressed = result.buffer;
    bytesConsumed = result.engine.bytesWritten;
  } catch (err) {
    return {
      ok: false,
      error: `Failed to decompress ${params.encoding} sidecar: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (bytesConsumed !== params.compressed.byteLength) {
    return {
      ok: false,
      decompressedBytes: decompressed.byteLength,
      error: `Invalid ${params.encoding} sidecar: trailing unconsumed bytes (${params.compressed.byteLength - bytesConsumed} B trailing; consumed ${bytesConsumed}/${params.compressed.byteLength} B)`,
    };
  }

  if (
    params.expectedSourceBytes !== undefined &&
    decompressed.byteLength !== params.expectedSourceBytes
  ) {
    return {
      ok: false,
      decompressedBytes: decompressed.byteLength,
      error: `Decompressed byte length mismatch: expected ${params.expectedSourceBytes}, got ${decompressed.byteLength}`,
    };
  }

  const actualSha256 = sha256Hex(decompressed);
  const expected = params.expectedSourceSha256.toLowerCase();
  if (actualSha256 !== expected) {
    return {
      ok: false,
      decompressedBytes: decompressed.byteLength,
      actualSha256,
      error: `Decompressed SHA-256 mismatch: expected ${expected}, got ${actualSha256}`,
    };
  }

  return {
    ok: true,
    decompressedBytes: decompressed.byteLength,
    actualSha256,
  };
}

export function stripSidecarBuffers(
  sidecars: readonly GeneratedSidecar[],
): readonly PrecompressedSidecarEntry[] {
  return sidecars.map((s) => ({
    path: s.path,
    sourcePath: s.sourcePath,
    encoding: s.encoding,
    bytes: s.bytes,
    sha256: s.sha256,
  }));
}
