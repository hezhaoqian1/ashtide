/// <reference path="./node-env.d.ts" />
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import {
  assertSafeBaseDir,
  inspectPathColonAndReservedDevice,
  PathCollisionTrie,
  WINDOWS_DEVICE_PREFIX_REGEX,
  WINDOWS_DRIVE_RELATIVE_REGEX,
} from './path-safety.ts';
import { compareCodePoint } from './repro.ts';

const SIG_LOCAL_FILE_HEADER = 0x04034b50;
const SIG_CENTRAL_DIR_HEADER = 0x02014b50;
const SIG_END_OF_CENTRAL_DIR = 0x06054b50;

const ZIP_VERSION_MADE_BY_UNIX_20 = (3 << 8) | 20;
const ZIP_VERSION_NEEDED_20 = 20;
const ZIP_FLAG_UTF8 = 0x0800;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_UNIX_REGULAR_FILE_ATTRS = (0o100644 << 16) >>> 0;
const ZIP_UNIX_TYPE_MASK = 0o170000;
const ZIP_UNIX_TYPE_SYMLINK = 0o120000;
const ZIP_UNIX_TYPE_REG = 0o100000;
const ZIP_UNIX_TYPE_DIR = 0o040000;

const MAX_ZIP32_ENTRIES = 0xfffe;
const MAX_ZIP32_BYTES = 0xfffffffe;
const MAX_EOCD_COMMENT_BYTES = 65_535;
const DEFAULT_MAX_EXTRACT_BYTES = 256 * 1024 * 1024;
const ZIP_WINDOWS_REPARSE_ATTR = 0x0400;
const WINDOWS_RESERVED_SEGMENT_REGEX =
  /^(?:CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])(?:\s*(?:\.|$))/i;
const WINDOWS_ILLEGAL_CHARS_REGEX = /[<>:"|?*]/;
const WINDOWS_DRIVE_PREFIX_REGEX = /^[A-Za-z]:/;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true });

export interface ZipInputEntry {
  readonly path: string;
  readonly data: Uint8Array;
}

export interface CreateDeterministicZipOptions {
  readonly mtimeEpochSec?: number;
  readonly compressionLevel?: number;
}

export interface ParsedZipEntry {
  readonly path: string;
  readonly compressionMethod: number;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly crc32: number;
  readonly compressedBytes: number;
  readonly uncompressedBytes: number;
  readonly data: Uint8Array;
}

export interface ReadZipOptions {
  readonly maxTotalUncompressedBytes?: number;
}

export interface ExtractZipOptions extends ReadZipOptions {
  readonly baseDir?: string;
}

export interface ExtractedZipEntry {
  readonly path: string;
  readonly fullPath: string;
  readonly bytes: number;
  readonly crc32: number;
}

const CRC32_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let bit = 0; bit < 8; bit += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.byteLength; i += 1) {
    const idx = (crc ^ data[i]!) & 0xff;
    crc = CRC32_TABLE[idx]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function epochSecToDosDateTimeUtc(epochSec: number): {
  readonly dosTime: number;
  readonly dosDate: number;
} {
  if (!Number.isFinite(epochSec)) {
    throw new Error(`Invalid ZIP mtime epoch seconds: ${String(epochSec)}`);
  }
  const minDosEpochSec = Math.floor(Date.UTC(1980, 0, 1, 0, 0, 0) / 1000);
  const maxDosEpochSec = Math.floor(Date.UTC(2107, 11, 31, 23, 59, 58) / 1000);
  const clamped = Math.min(maxDosEpochSec, Math.max(minDosEpochSec, Math.floor(epochSec)));

  const dt = new Date(clamped * 1000);
  const year = dt.getUTCFullYear() - 1980;
  const month = dt.getUTCMonth() + 1;
  const day = dt.getUTCDate();
  const hours = dt.getUTCHours();
  const minutes = dt.getUTCMinutes();
  const twoSeconds = Math.floor(dt.getUTCSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (twoSeconds & 0x1f);
  const dosDate = ((year & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function hasUnpairedSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= str.length) {
        return true;
      }
      const next = str.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export function normalizeZipEntryPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new Error('ZIP entry path must be a non-empty string');
  }
  if (hasUnpairedSurrogate(rawPath)) {
    throw new Error(`ZIP entry path contains unpaired UTF-16 surrogate: ${JSON.stringify(rawPath)}`);
  }
  if (rawPath.includes('\0') || /[\x00-\x1f\x7f]/.test(rawPath)) {
    throw new Error(`ZIP entry path contains control characters: ${JSON.stringify(rawPath)}`);
  }
  if (rawPath.includes('\\')) {
    throw new Error(`ZIP entry path must use POSIX "/" separators, not backslashes: "${rawPath}"`);
  }
  if (rawPath.startsWith('/') || WINDOWS_DRIVE_PREFIX_REGEX.test(rawPath)) {
    throw new Error(`ZIP entry path must be relative (no leading "/" or drive prefix): "${rawPath}"`);
  }
  if (rawPath.endsWith('/')) {
    throw new Error(`ZIP file entry path must not end with "/": "${rawPath}"`);
  }

  const segments = rawPath.split('/');
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.length === 0 || seg === '.' || seg === '..') {
      throw new Error(`ZIP entry path contains invalid or traversal segment: "${rawPath}"`);
    }
    if (WINDOWS_ILLEGAL_CHARS_REGEX.test(seg)) {
      throw new Error(`ZIP entry path contains forbidden filename character in "${seg}": "${rawPath}"`);
    }
    if (WINDOWS_RESERVED_SEGMENT_REGEX.test(seg)) {
      throw new Error(`ZIP entry path contains Windows-reserved segment "${seg}": "${rawPath}"`);
    }
    if (seg.endsWith(' ') || seg.endsWith('.')) {
      throw new Error(`ZIP entry path segment has trailing space or dot "${seg}": "${rawPath}"`);
    }
  }

  return segments.join('/');
}

function registerPathAndCheckCollisions(
  safePath: string,
  isDirectory: boolean,
  pathTrie: PathCollisionTrie,
  trackExplicitDirs = false,
): void {
  const result = pathTrie.register(safePath, isDirectory, trackExplicitDirs);
  if (result.ok) {
    return;
  }
  switch (result.kind) {
    case 'file-dir-collision':
      throw new Error(`ZIP path collides between file and directory: "${safePath}"`);
    case 'dir-case-collision':
      throw new Error(
        `Case-colliding ZIP directory path "${result.incomingDir}" conflicts with "${result.existingDir}"`,
      );
    case 'duplicate-explicit-dir':
      throw new Error(`Duplicate or case-colliding ZIP directory entry: "${safePath}/"`);
    case 'duplicate-file':
      throw new Error(`Duplicate or case-colliding ZIP entry path: "${safePath}"`);
  }
}

interface PreparedZipEntry {
  readonly path: string;
  readonly nameBytes: Uint8Array;
  readonly rawBytes: Uint8Array;
  readonly compressedBytes: Uint8Array;
  readonly method: number;
  readonly crc: number;
  readonly localHeaderOffset: number;
}

const ALREADY_COMPRESSED_EXTENSIONS = new Set<string>([
  '.br',
  '.gz',
  '.png',
  '.webp',
  '.jpg',
  '.jpeg',
  '.woff2',
  '.zip',
]);

function isAlreadyCompressedPath(zipPath: string): boolean {
  const dotIdx = zipPath.lastIndexOf('.');
  if (dotIdx < 0) {
    return false;
  }
  return ALREADY_COMPRESSED_EXTENSIONS.has(zipPath.slice(dotIdx).toLowerCase());
}

export function createDeterministicZip(
  entries: readonly ZipInputEntry[],
  options: CreateDeterministicZipOptions = {},
): Uint8Array {
  if (entries.length > MAX_ZIP32_ENTRIES) {
    throw new Error(
      `ZIP entry count ${entries.length} exceeds standard ZIP32 limit (${MAX_ZIP32_ENTRIES})`,
    );
  }

  const compressionLevel = options.compressionLevel ?? 9;
  if (!Number.isInteger(compressionLevel) || compressionLevel < 0 || compressionLevel > 9) {
    throw new Error(`Invalid ZIP compressionLevel: ${String(compressionLevel)} (expected 0..9)`);
  }

  const { dosTime, dosDate } = epochSecToDosDateTimeUtc(options.mtimeEpochSec ?? 0);

  const normalizedEntries: { readonly path: string; readonly data: Uint8Array }[] = [];
  const pathTrie = new PathCollisionTrie();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const safePath = normalizeZipEntryPath(entry.path);
    registerPathAndCheckCollisions(safePath, false, pathTrie);
    normalizedEntries.push({ path: safePath, data: entry.data });
  }

  normalizedEntries.sort((a, b) => compareCodePoint(a.path, b.path));

  const prepared: PreparedZipEntry[] = [];
  let localSectionBytes = 0;
  let centralDirBytes = 0;

  for (let i = 0; i < normalizedEntries.length; i += 1) {
    const item = normalizedEntries[i]!;
    const nameBytes = TEXT_ENCODER.encode(item.path);
    if (nameBytes.byteLength > 0xffff) {
      throw new Error(`ZIP entry name exceeds 65535 UTF-8 bytes: "${item.path}"`);
    }
    if (item.data.byteLength > MAX_ZIP32_BYTES) {
      throw new Error(`ZIP entry exceeds 4 GiB ZIP32 limit: "${item.path}"`);
    }

    const entryCrc = crc32(item.data);
    let method = ZIP_METHOD_STORE;
    let payload = item.data;

    if (compressionLevel > 0 && item.data.byteLength > 0 && !isAlreadyCompressedPath(item.path)) {
      const deflated = deflateRawSync(item.data, { level: compressionLevel });
      if (deflated.byteLength < item.data.byteLength) {
        method = ZIP_METHOD_DEFLATE;
        payload = deflated;
      }
    }

    const localHeaderOffset = localSectionBytes;
    const localRecordLen = 30 + nameBytes.byteLength + payload.byteLength;
    const centralRecordLen = 46 + nameBytes.byteLength;

    localSectionBytes += localRecordLen;
    centralDirBytes += centralRecordLen;

    if (localSectionBytes + centralDirBytes + 22 > MAX_ZIP32_BYTES) {
      throw new Error('Total ZIP archive size exceeds 4 GiB ZIP32 limit');
    }

    prepared.push({
      path: item.path,
      nameBytes,
      rawBytes: item.data,
      compressedBytes: payload,
      method,
      crc: entryCrc,
      localHeaderOffset,
    });
  }

  const totalBytes = localSectionBytes + centralDirBytes + 22;
  const output = new Uint8Array(totalBytes);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);

  // 1. Write Local File Headers + payloads
  let offset = 0;
  for (let i = 0; i < prepared.length; i += 1) {
    const entry = prepared[i]!;
    view.setUint32(offset, SIG_LOCAL_FILE_HEADER, true);
    view.setUint16(offset + 4, ZIP_VERSION_NEEDED_20, true);
    view.setUint16(offset + 6, ZIP_FLAG_UTF8, true);
    view.setUint16(offset + 8, entry.method, true);
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, entry.crc, true);
    view.setUint32(offset + 18, entry.compressedBytes.byteLength, true);
    view.setUint32(offset + 22, entry.rawBytes.byteLength, true);
    view.setUint16(offset + 26, entry.nameBytes.byteLength, true);
    view.setUint16(offset + 28, 0, true);
    offset += 30;

    output.set(entry.nameBytes, offset);
    offset += entry.nameBytes.byteLength;

    output.set(entry.compressedBytes, offset);
    offset += entry.compressedBytes.byteLength;
  }

  // 2. Write Central Directory Headers
  const centralDirOffset = offset;
  for (let i = 0; i < prepared.length; i += 1) {
    const entry = prepared[i]!;
    view.setUint32(offset, SIG_CENTRAL_DIR_HEADER, true);
    view.setUint16(offset + 4, ZIP_VERSION_MADE_BY_UNIX_20, true);
    view.setUint16(offset + 6, ZIP_VERSION_NEEDED_20, true);
    view.setUint16(offset + 8, ZIP_FLAG_UTF8, true);
    view.setUint16(offset + 10, entry.method, true);
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, entry.crc, true);
    view.setUint32(offset + 20, entry.compressedBytes.byteLength, true);
    view.setUint32(offset + 24, entry.rawBytes.byteLength, true);
    view.setUint16(offset + 28, entry.nameBytes.byteLength, true);
    view.setUint16(offset + 30, 0, true); // extra length
    view.setUint16(offset + 32, 0, true); // comment length
    view.setUint16(offset + 34, 0, true); // disk number start
    view.setUint16(offset + 36, 0, true); // internal file attributes
    view.setUint32(offset + 38, ZIP_UNIX_REGULAR_FILE_ATTRS, true);
    view.setUint32(offset + 42, entry.localHeaderOffset, true);
    offset += 46;

    output.set(entry.nameBytes, offset);
    offset += entry.nameBytes.byteLength;
  }

  // 3. Write End of Central Directory Record (EOCD)
  view.setUint32(offset, SIG_END_OF_CENTRAL_DIR, true);
  view.setUint16(offset + 4, 0, true); // disk number
  view.setUint16(offset + 6, 0, true); // disk with central dir
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralDirBytes, true);
  view.setUint32(offset + 16, centralDirOffset, true);
  view.setUint16(offset + 20, 0, true); // comment length

  return output;
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const len = bytes.byteLength;
  if (len < 22) {
    throw new Error(`Invalid ZIP archive: file too small (${len} bytes)`);
  }
  const minOffset = Math.max(0, len - 22 - MAX_EOCD_COMMENT_BYTES);
  for (let pos = len - 22; pos >= minOffset; pos -= 1) {
    if (view.getUint32(pos, true) !== SIG_END_OF_CENTRAL_DIR) {
      continue;
    }
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === len) {
      return pos;
    }
  }
  throw new Error('Invalid ZIP archive: End of Central Directory record not found');
}

export function readZipEntries(
  archiveBytes: Uint8Array,
  options: ReadZipOptions = {},
): readonly ParsedZipEntry[] {
  const maxTotalBytes = options.maxTotalUncompressedBytes ?? DEFAULT_MAX_EXTRACT_BYTES;
  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 0) {
    throw new Error(`Invalid maxTotalUncompressedBytes: ${String(maxTotalBytes)}`);
  }

  const view = new DataView(
    archiveBytes.buffer,
    archiveBytes.byteOffset,
    archiveBytes.byteLength,
  );
  const eocdOffset = findEocdOffset(archiveBytes, view);

  const diskNum = view.getUint16(eocdOffset + 4, true);
  const cdDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (diskNum !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error('Unsupported multi-disk ZIP archive');
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Unsupported ZIP64 archive');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Corrupt ZIP archive: Central Directory extends past EOCD');
  }
  if (cdOffset + cdSize !== eocdOffset) {
    throw new Error('Corrupt ZIP archive: unexpected trailing data between Central Directory and EOCD');
  }

  const parsed: ParsedZipEntry[] = [];
  const pathTrie = new PathCollisionTrie();
  let totalUncompressed = 0;
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > cdEnd) {
      throw new Error(`Corrupt ZIP archive: truncated Central Directory entry #${i}`);
    }
    if (view.getUint32(pos, true) !== SIG_CENTRAL_DIR_HEADER) {
      throw new Error(`Corrupt ZIP archive: bad Central Directory signature at offset ${pos}`);
    }

    const versionMadeBy = view.getUint16(pos + 4, true);
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const dosTime = view.getUint16(pos + 12, true);
    const dosDate = view.getUint16(pos + 14, true);
    const expectedCrc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const externalAttrs = view.getUint32(pos + 38, true);
    const localOffset = view.getUint32(pos + 42, true);

    const recordEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (recordEnd > cdEnd) {
      throw new Error(`Corrupt ZIP archive: Central Directory entry #${i} exceeds bounds`);
    }

    const nameBytes = archiveBytes.subarray(pos + 46, pos + 46 + nameLen);
    let rawName: string;
    try {
      rawName = TEXT_DECODER.decode(nameBytes);
    } catch {
      throw new Error(`Corrupt ZIP archive: invalid UTF-8 filename in entry #${i}`);
    }
    pos = recordEnd;

    if ((flags & 0x0001) !== 0) {
      throw new Error(`Unsupported encrypted ZIP entry: "${rawName}"`);
    }
    if ((flags & 0x0008) !== 0) {
      throw new Error(`Unsupported streaming data-descriptor ZIP entry: "${rawName}"`);
    }

    const hostOs = versionMadeBy >>> 8;
    const unixMode = (externalAttrs >>> 16) & ZIP_UNIX_TYPE_MASK;
    if (unixMode === ZIP_UNIX_TYPE_SYMLINK) {
      throw new Error(`Forbidden symlink entry inside ZIP archive: "${rawName}"`);
    }
    if (unixMode !== 0 && unixMode !== ZIP_UNIX_TYPE_REG && unixMode !== ZIP_UNIX_TYPE_DIR) {
      throw new Error(`Forbidden special UNIX file entry inside ZIP archive: "${rawName}"`);
    }
    if ((externalAttrs & ZIP_WINDOWS_REPARSE_ATTR) !== 0) {
      throw new Error(`Forbidden Windows reparse-point/symlink entry inside ZIP archive: "${rawName}"`);
    }
    const isDosDirAttr =
      (hostOs === 0 || hostOs === 10 || hostOs === 11 || hostOs === 14) &&
      (externalAttrs & 0x10) !== 0;
    const hasDirMetadata = unixMode === ZIP_UNIX_TYPE_DIR || isDosDirAttr;
    if (rawName.endsWith('/') && unixMode === ZIP_UNIX_TYPE_REG) {
      throw new Error(
        `Corrupt ZIP archive: directory path "${rawName}" carries regular-file UNIX mode`,
      );
    }
    if (!rawName.endsWith('/') && hasDirMetadata) {
      throw new Error(
        `Corrupt ZIP archive: directory-mode entry "${rawName}" is missing trailing "/"`,
      );
    }

    // Validate & skip explicit directory entries from external archives
    if (rawName.endsWith('/')) {
      const safeDirPath = normalizeZipEntryPath(rawName.slice(0, -1));
      if (uncompressedSize !== 0) {
        throw new Error(`Invalid non-empty directory entry inside ZIP archive: "${rawName}"`);
      }
      if (method !== ZIP_METHOD_STORE && method !== ZIP_METHOD_DEFLATE) {
        throw new Error(`Unsupported ZIP compression method ${method} for directory "${rawName}"`);
      }
      if (expectedCrc !== 0) {
        throw new Error(`Invalid CRC-32 on directory entry inside ZIP archive: "${rawName}"`);
      }
      if (localOffset + 30 > cdOffset) {
        throw new Error(`Corrupt ZIP archive: Local File Header out of bounds for directory "${rawName}"`);
      }
      if (view.getUint32(localOffset, true) !== SIG_LOCAL_FILE_HEADER) {
        throw new Error(`Corrupt ZIP archive: bad Local File Header signature for directory "${rawName}"`);
      }
      const localFlags = view.getUint16(localOffset + 6, true);
      const localMethod = view.getUint16(localOffset + 8, true);
      const localCrc = view.getUint32(localOffset + 14, true);
      const localCompSize = view.getUint32(localOffset + 18, true);
      const localUncompSize = view.getUint32(localOffset + 22, true);
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > cdOffset) {
        throw new Error(`Corrupt ZIP archive: directory payload out of bounds for "${rawName}"`);
      }
      let localName: string;
      try {
        localName = TEXT_DECODER.decode(
          archiveBytes.subarray(localOffset + 30, localOffset + 30 + localNameLen),
        );
      } catch {
        throw new Error(`Corrupt ZIP archive: invalid UTF-8 Local File Header name for directory "${rawName}"`);
      }
      if (
        localName !== rawName ||
        localMethod !== method ||
        localFlags !== flags ||
        localCrc !== expectedCrc ||
        localCompSize !== compressedSize ||
        localUncompSize !== uncompressedSize
      ) {
        throw new Error(`Corrupt ZIP archive: Local/Central header mismatch for directory "${rawName}"`);
      }
      if (method === ZIP_METHOD_STORE) {
        if (compressedSize !== 0) {
          throw new Error(`Invalid non-empty directory entry inside ZIP archive: "${rawName}"`);
        }
      } else {
        const compressedSlice = archiveBytes.subarray(dataStart, dataEnd);
        let inflated: Uint8Array;
        let bytesRead: number;
        try {
          const res = inflateRawSync(compressedSlice, {
            maxOutputLength: 1,
            info: true,
          });
          inflated = res.buffer;
          bytesRead = res.engine.bytesWritten;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          throw new Error(`Failed to inflate ZIP directory entry "${rawName}": ${message}`);
        }
        if (bytesRead !== compressedSlice.byteLength) {
          throw new Error(
            `Corrupt ZIP directory entry "${rawName}": DEFLATE payload has ${compressedSlice.byteLength - bytesRead} trailing unconsumed byte(s)`,
          );
        }
        if (inflated.byteLength !== 0) {
          throw new Error(`Invalid non-empty directory entry inside ZIP archive: "${rawName}"`);
        }
      }
      registerPathAndCheckCollisions(safeDirPath, true, pathTrie, true);
      continue;
    }

    const safePath = normalizeZipEntryPath(rawName);
    registerPathAndCheckCollisions(safePath, false, pathTrie, true);

    if (method !== ZIP_METHOD_STORE && method !== ZIP_METHOD_DEFLATE) {
      throw new Error(`Unsupported ZIP compression method ${method} for "${safePath}"`);
    }

    if (localOffset + 30 > cdOffset) {
      throw new Error(`Corrupt ZIP archive: Local File Header out of bounds for "${safePath}"`);
    }
    if (view.getUint32(localOffset, true) !== SIG_LOCAL_FILE_HEADER) {
      throw new Error(`Corrupt ZIP archive: bad Local File Header signature for "${safePath}"`);
    }

    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localCompSize = view.getUint32(localOffset + 18, true);
    const localUncompSize = view.getUint32(localOffset + 22, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);

    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Corrupt ZIP archive: compressed payload out of bounds for "${safePath}"`);
    }

    const localNameBytes = archiveBytes.subarray(localOffset + 30, localOffset + 30 + localNameLen);
    let localName: string;
    try {
      localName = TEXT_DECODER.decode(localNameBytes);
    } catch {
      throw new Error(`Corrupt ZIP archive: invalid UTF-8 Local File Header name for "${safePath}"`);
    }
    if (
      localName !== rawName ||
      localMethod !== method ||
      localFlags !== flags ||
      localCrc !== expectedCrc ||
      localCompSize !== compressedSize ||
      localUncompSize !== uncompressedSize
    ) {
      throw new Error(`Corrupt ZIP archive: Local/Central header mismatch for "${safePath}"`);
    }

    const remainingBudget = maxTotalBytes - totalUncompressed;
    if (uncompressedSize > remainingBudget) {
      throw new Error(
        `ZIP extraction size limit exceeded at "${safePath}" (${totalUncompressed + uncompressedSize} > ${maxTotalBytes} bytes)`,
      );
    }

    const compressedSlice = archiveBytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === ZIP_METHOD_STORE) {
      if (compressedSize !== uncompressedSize) {
        throw new Error(`Corrupt STORE ZIP entry size mismatch for "${safePath}"`);
      }
      data = new Uint8Array(compressedSlice);
    } else {
      let bytesRead: number;
      try {
        const inflateCap = Math.max(1, Math.min(remainingBudget, uncompressedSize));
        const { buffer: inflated, engine } = inflateRawSync(compressedSlice, {
          maxOutputLength: inflateCap,
          info: true,
        });
        bytesRead = engine.bytesWritten;
        data = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed to inflate ZIP entry "${safePath}": ${message}`);
      }
      if (bytesRead !== compressedSlice.byteLength) {
        throw new Error(
          `Corrupt ZIP entry "${safePath}": DEFLATE payload has ${compressedSlice.byteLength - bytesRead} trailing unconsumed byte(s)`,
        );
      }
    }

    if (data.byteLength !== uncompressedSize) {
      throw new Error(
        `ZIP uncompressed size mismatch for "${safePath}": expected ${uncompressedSize}, got ${data.byteLength}`,
      );
    }

    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(
        `ZIP CRC-32 mismatch for "${safePath}": expected 0x${expectedCrc.toString(16).padStart(8, '0')}, got 0x${actualCrc.toString(16).padStart(8, '0')}`,
      );
    }

    totalUncompressed += data.byteLength;
    parsed.push({
      path: safePath,
      compressionMethod: method,
      dosTime,
      dosDate,
      crc32: actualCrc,
      compressedBytes: compressedSize,
      uncompressedBytes: data.byteLength,
      data,
    });
  }

  if (pos !== cdEnd) {
    throw new Error('Corrupt ZIP archive: Central Directory length mismatch (unparsed trailing records)');
  }

  return parsed;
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

function isEnoentError(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === 'object' &&
    'code' in err &&
    (err as { readonly code?: unknown }).code === 'ENOENT'
  );
}

export function extractZipSafe(
  archiveBytes: Uint8Array,
  destDir: string,
  options: ExtractZipOptions = {},
): readonly ExtractedZipEntry[] {
  if (typeof destDir !== 'string' || /[\x00-\x1f\x7f]/.test(destDir)) {
    throw new Error('Invalid ZIP extract destination: must be a string without control characters');
  }
  const trimmedDest = destDir.trim();
  if (trimmedDest.length === 0) {
    throw new Error('Invalid ZIP extract destination: expected non-empty directory path');
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmedDest) || WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmedDest)) {
    throw new Error(`Invalid ZIP extract destination: unsafe Windows path "${trimmedDest}"`);
  }
  let resolvedBaseDir = resolve(process.cwd());
  if (options.baseDir !== undefined) {
    resolvedBaseDir = assertSafeBaseDir(options.baseDir);
  }
  const resolvedDest = resolve(resolvedBaseDir, trimmedDest);
  const destHazard = inspectPathColonAndReservedDevice(trimmedDest, resolvedDest, resolvedBaseDir);
  if (destHazard !== null) {
    throw new Error(
      `Invalid ZIP extract destination "${trimmedDest}": forbidden colon/ADS or Windows reserved device segment (${destHazard})`,
    );
  }
  // Walk upward through existing ancestors to block symlink/junction traversal and file-as-parent
  // Run before lstatSync(resolvedDest) and step past ENOENT/ENOTDIR so nested paths under a regular
  // file produce a deterministic non-directory ancestor error on both Windows and POSIX.
  const normKey = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  const isSameOrAncestorPath = (ancestor: string, target: string): boolean => {
    const a = normKey(resolve(ancestor));
    const t = normKey(resolve(target));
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
  };
  const isStrictDescendantOf = (base: string, candidate: string): boolean =>
    normKey(resolve(base)) !== normKey(resolve(candidate)) && isSameOrAncestorPath(base, candidate);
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
  let realBaseDir = resolvedBaseDir;
  try {
    realBaseDir = realpathSync(resolvedBaseDir);
  } catch {
    realBaseDir = resolvedBaseDir;
  }
  const darwinSystemLinks =
    process.platform === 'darwin' ? new Set(['/tmp', '/var', '/etc']) : null;
  const isAmbientSystemPrefix = (p: string): boolean => {
    if (darwinSystemLinks !== null && darwinSystemLinks.has(p)) {
      return true;
    }
    if (
      isSameOrAncestorPath(p, cwdPath) ||
      isSameOrAncestorPath(p, realCwd) ||
      isSameOrAncestorPath(p, resolvedBaseDir) ||
      isSameOrAncestorPath(p, realBaseDir)
    ) {
      return true;
    }
    if (
      sysTmp !== null &&
      isSameOrAncestorPath(p, sysTmp) &&
      !isStrictDescendantOf(cwdPath, p) &&
      !isStrictDescendantOf(realCwd, p) &&
      !isStrictDescendantOf(resolvedBaseDir, p) &&
      !isStrictDescendantOf(realBaseDir, p)
    ) {
      return true;
    }
    return false;
  };

  let probe = dirname(resolvedDest);
  while (true) {
    let ancestorStat: ReturnType<typeof lstatSync> | null = null;
    try {
      ancestorStat = lstatSync(probe);
    } catch (err) {
      const code = (err as { readonly code?: unknown } | null)?.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw err;
      }
      ancestorStat = null;
    }
    if (ancestorStat !== null) {
      if (ancestorStat.isSymbolicLink()) {
        if (!isAmbientSystemPrefix(probe)) {
          throw new Error(`Refusing to extract ZIP through symbolic link ancestor: ${probe}`);
        }
      } else if (!ancestorStat.isDirectory()) {
        throw new Error(`Refusing to extract ZIP under non-directory ancestor: ${probe}`);
      }
    }
    const parent = dirname(probe);
    if (parent === probe) {
      break;
    }
    probe = parent;
  }

  let destStat: ReturnType<typeof lstatSync> | null = null;
  try {
    destStat = lstatSync(resolvedDest);
  } catch (err) {
    if (!isEnoentError(err)) {
      throw err;
    }
    destStat = null;
  }
  if (destStat !== null) {
    if (destStat.isSymbolicLink() || !destStat.isDirectory()) {
      throw new Error(`Refusing to extract ZIP into non-directory or symlink path: ${resolvedDest}`);
    }
  }

  // Validate entire archive before creating destDir on disk
  const entries = readZipEntries(archiveBytes, options);
  if (destStat === null) {
    mkdirSync(resolvedDest, { recursive: true });
  }

  const realDest = realpathSync(resolvedDest);
  const extracted: ExtractedZipEntry[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const targetPath = resolve(realDest, entry.path);
    if (!isInsideStrict(realDest, targetPath)) {
      throw new Error(`ZIP entry escapes destination directory: "${entry.path}"`);
    }

    // Walk and create parent directory segments one by one to block symlink traversal before mkdir
    const segments = entry.path.split('/');
    let currentDir = realDest;
    for (let s = 0; s < segments.length - 1; s += 1) {
      const nextDir = resolve(currentDir, segments[s]!);
      if (!isInsideStrict(realDest, nextDir)) {
        throw new Error(`ZIP entry parent directory escapes destination: "${entry.path}"`);
      }
      let segStat: ReturnType<typeof lstatSync> | null = null;
      try {
        segStat = lstatSync(nextDir);
      } catch (err) {
        if (!isEnoentError(err)) {
          throw err;
        }
        segStat = null;
      }
      if (segStat !== null) {
        if (segStat.isSymbolicLink() || !segStat.isDirectory()) {
          throw new Error(
            `ZIP entry parent path collides with symlink or non-directory: "${entry.path}"`,
          );
        }
      } else {
        mkdirSync(nextDir);
      }
      const realNextDir = realpathSync(nextDir);
      if (!isInsideStrict(realDest, realNextDir)) {
        throw new Error(`ZIP entry parent directory escapes destination via symlink: "${entry.path}"`);
      }
      currentDir = realNextDir;
    }

    // Derive final file target strictly from canonicalized currentDir and refuse overwriting symlinks/dirs
    const finalTarget = resolve(currentDir, segments[segments.length - 1]!);
    if (!isInsideStrict(realDest, finalTarget)) {
      throw new Error(`ZIP entry escapes destination directory: "${entry.path}"`);
    }
    let existingTarget: ReturnType<typeof lstatSync> | null = null;
    try {
      existingTarget = lstatSync(finalTarget);
    } catch (err) {
      if (!isEnoentError(err)) {
        throw err;
      }
      existingTarget = null;
    }
    if (existingTarget !== null) {
      if (existingTarget.isSymbolicLink() || !existingTarget.isFile()) {
        throw new Error(`Refusing to overwrite symlink or directory at ZIP target: "${entry.path}"`);
      }
    }

    writeFileSync(finalTarget, entry.data);
    extracted.push({
      path: entry.path,
      fullPath: finalTarget,
      bytes: entry.uncompressedBytes,
      crc32: entry.crc32,
    });
  }

  return extracted;
}
