/// <reference path="./node-env.d.ts" />
import { dirname, posix as posixPath, relative, resolve, win32 as win32Path } from 'node:path';

const ASCII_CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

function isWinHostPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
}

export function resolveForPathPlatform(platform: string, ...paths: string[]): string {
  if (platform === 'win32') {
    return win32Path.resolve(...paths);
  }
  for (let i = paths.length - 1; i >= 0; i -= 1) {
    const seg = paths[i]!;
    if (seg.startsWith('/') && !isWinHostPath(seg)) {
      return posixPath.resolve(...paths.slice(i));
    }
  }
  return resolve(...paths);
}

export function dirnameForPathPlatform(platform: string, pathValue: string): string {
  if (platform === 'win32') {
    return win32Path.dirname(pathValue);
  }
  return pathValue.startsWith('/') && !isWinHostPath(pathValue)
    ? posixPath.dirname(pathValue)
    : dirname(pathValue);
}

export function relativeForPathPlatform(platform: string, from: string, to: string): string {
  if (platform === 'win32') {
    return win32Path.relative(from, to);
  }
  const fromIsPosix = from.startsWith('/') && !isWinHostPath(from);
  const toIsPosix = to.startsWith('/') && !isWinHostPath(to);
  if (toIsPosix) {
    if (fromIsPosix) {
      return posixPath.relative(from, to);
    }
    if (isWinHostPath(from)) {
      return posixPath.resolve(to);
    }
  }
  if (fromIsPosix && isWinHostPath(to)) {
    return to;
  }
  return relative(from, to);
}

export const WINDOWS_DEVICE_PREFIX_REGEX = /^[\\/]{2}[?.][\\/]/;
export const WINDOWS_DRIVE_RELATIVE_REGEX = /^[A-Za-z]:(?![\\/])/;
export const WINDOWS_RESERVED_DEVICE_STEM_REGEX =
  /^(?:CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])$/i;

export function assertSafeBaseDir(baseDir: string, platform: string = process.platform): string {
  if (typeof baseDir !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(baseDir)) {
    throw new Error('Invalid baseDir: path must not contain ASCII control characters');
  }
  const trimmed = baseDir.trim();
  if (trimmed.length === 0) {
    throw new Error('Invalid baseDir: expected non-empty path');
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid baseDir: Windows device or verbatim prefix path is not allowed ("${trimmed}")`,
    );
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmed)) {
    throw new Error(`Invalid baseDir: Windows drive-relative path is not allowed ("${trimmed}")`);
  }
  const resolved = resolveForPathPlatform(platform, trimmed);
  if (platform === 'win32') {
    if (
      trimmed.replace(/^[A-Za-z]:/, '').includes(':') ||
      resolved.replace(/^[A-Za-z]:/, '').includes(':')
    ) {
      throw new Error(
        `Invalid baseDir: colons / NTFS alternate data streams are not allowed ("${trimmed}")`,
      );
    }
    if (
      hasWindowsReservedDeviceSegment(trimmed) ||
      hasWindowsReservedDeviceSegment(resolved)
    ) {
      throw new Error(
        `Invalid baseDir: Windows reserved device name is not allowed ("${trimmed}")`,
      );
    }
  }
  return resolved;
}

export function validateChromePath(
  rawChromePath: string,
  label = 'chromePath',
  baseDir?: string,
  platform: string = process.platform,
): string {
  if (typeof rawChromePath !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(rawChromePath)) {
    throw new Error(`Invalid ${label}: path must not contain ASCII control characters`);
  }
  const trimmed = rawChromePath.trim();
  if (trimmed.length === 0) {
    throw new Error(`Invalid ${label}: expected a non-empty Chrome executable path`);
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${label}: Windows device prefix path is not allowed ("${trimmed}")`);
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${label}: Windows drive-relative path is not allowed ("${trimmed}")`);
  }
  const effectiveBase =
    baseDir !== undefined
      ? assertSafeBaseDir(baseDir, platform)
      : resolveForPathPlatform(platform, process.cwd());
  const hazard = inspectPathColonAndReservedDevice(
    trimmed,
    resolveForPathPlatform(platform, effectiveBase, trimmed),
    effectiveBase,
    platform,
  );
  if (hazard !== null) {
    throw new Error(
      `Invalid ${label}: contains forbidden colon/ADS or Windows reserved device segment (${hazard})`,
    );
  }
  return trimmed;
}

interface PathTrieNode {
  readonly name: string;
  isFile: boolean;
  isDir: boolean;
  isExplicitDir: boolean;
  children: Map<string, PathTrieNode> | null;
}

export type PathCollisionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly kind: 'file-dir-collision'; readonly collidingFile?: string }
  | {
      readonly ok: false;
      readonly kind: 'dir-case-collision';
      readonly incomingDir: string;
      readonly existingDir: string;
    }
  | { readonly ok: false; readonly kind: 'duplicate-explicit-dir' }
  | { readonly ok: false; readonly kind: 'duplicate-file' };

/**
 * O(total path bytes) per-segment trie for detecting duplicate paths, case-insensitive
 * collisions on directory or file segments, and file-vs-directory prefix conflicts without
 * allocating O(depth²) ancestor prefix strings.
 */
export class PathCollisionTrie {
  private readonly root = new Map<string, PathTrieNode>();

  register(
    safePath: string,
    isDirectory: boolean,
    trackExplicitDirs = false,
  ): PathCollisionResult {
    const segments = safePath.split('/');
    const ancestorLimit = isDirectory ? segments.length : segments.length - 1;
    let level = this.root;
    let currentNode: PathTrieNode | undefined;

    for (let i = 0; i < ancestorLimit; i += 1) {
      const seg = segments[i]!;
      const segKey = seg.toLowerCase();
      let node = level.get(segKey);
      if (node !== undefined) {
        if (node.isFile) {
          return {
            ok: false,
            kind: 'file-dir-collision',
            collidingFile: segments.slice(0, i + 1).join('/').toLowerCase(),
          };
        }
        if (node.name !== seg) {
          const incomingDir = segments.slice(0, i + 1).join('/');
          const existingDir =
            i === 0 ? node.name : `${segments.slice(0, i).join('/')}/${node.name}`;
          return {
            ok: false,
            kind: 'dir-case-collision',
            incomingDir,
            existingDir,
          };
        }
      } else {
        node = {
          name: seg,
          isFile: false,
          isDir: true,
          isExplicitDir: false,
          children: null,
        };
        level.set(segKey, node);
      }
      currentNode = node;
      if (i + 1 < segments.length) {
        if (node.children === null) {
          node.children = new Map<string, PathTrieNode>();
        }
        level = node.children;
      }
    }

    if (isDirectory) {
      if (trackExplicitDirs && currentNode !== undefined) {
        if (currentNode.isExplicitDir) {
          return { ok: false, kind: 'duplicate-explicit-dir' };
        }
        currentNode.isExplicitDir = true;
      }
      return { ok: true };
    }

    const leafSeg = segments[segments.length - 1]!;
    const leafKey = leafSeg.toLowerCase();
    const existingLeaf = level.get(leafKey);
    if (existingLeaf !== undefined) {
      if (existingLeaf.isFile) {
        return { ok: false, kind: 'duplicate-file' };
      }
      return { ok: false, kind: 'file-dir-collision' };
    }
    level.set(leafKey, {
      name: leafSeg,
      isFile: true,
      isDir: false,
      isExplicitDir: false,
      children: null,
    });
    return { ok: true };
  }

  private findNode(relativePath: string): PathTrieNode | undefined {
    if (relativePath.length === 0) {
      return undefined;
    }
    const segments = relativePath.split('/');
    let level: Map<string, PathTrieNode> | null = this.root;
    let node: PathTrieNode | undefined;
    for (let i = 0; i < segments.length; i += 1) {
      if (level === null) {
        return undefined;
      }
      const seg = segments[i]!;
      if (seg.length === 0) {
        return undefined;
      }
      node = level.get(seg.toLowerCase());
      if (node === undefined) {
        return undefined;
      }
      level = node.children;
    }
    return node;
  }

  hasFile(relativePath: string): boolean {
    return this.findNode(relativePath)?.isFile === true;
  }

  hasPath(relativePath: string): boolean {
    return this.findNode(relativePath) !== undefined;
  }
}

export type PathHazardKind =
  | 'raw-colon'
  | 'raw-reserved'
  | 'resolved-colon'
  | 'resolved-reserved';

export function hasWindowsReservedDeviceSegment(pathValue: string): boolean {
  const withoutDrive = pathValue.replace(/^[A-Za-z]:/, '');
  const segments = withoutDrive.split(/[\\/]+/);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.length === 0) {
      continue;
    }
    const stem = seg.split(/[.:]/, 1)[0]!.replace(/ +$/, '');
    if (stem.length > 0 && WINDOWS_RESERVED_DEVICE_STEM_REGEX.test(stem)) {
      return true;
    }
  }
  return false;
}

/**
 * Strips shared ancestor directory segments from an absolute `rawPath` relative to
 * `resolvedBase`. When `rawPath` matches `resolvedBase` identically (modulo trailing
 * slashes), returns `''` (matching `relative(resolvedBase, resolvedPath) === ''`) so
 * benign POSIX workspaces containing `:` or reserved names (e.g. `/builds/org:ashtide`,
 * `/tmp/aux`) do not false-positive when targeted directly (`target === baseDir`).
 * Otherwise preserves at least the target leaf segment (`rawParts.length - 1`) so
 * hazardous leaves (e.g. `/builds/org:ashtide/CON`, `/builds/org:ashtide/a:b`) and
 * strict-ancestor targets are still caught.
 */
export function stripSharedBasePrefix(
  resolvedBase: string,
  rawPath: string,
  platform: string = process.platform,
): string {
  const isSpoofedWinHostPosix =
    platform !== 'win32' &&
    platform === process.platform &&
    resolve('/') !== '/' &&
    isWinHostPath(resolvedBase);
  if (platform !== 'win32' && isWinHostPath(rawPath) && !isSpoofedWinHostPosix) {
    return rawPath;
  }
  const usePosixSeparators = platform !== 'win32' && !isSpoofedWinHostPosix;
  if (usePosixSeparators) {
    if (!rawPath.startsWith('/')) {
      return rawPath;
    }
  } else if (
    !rawPath.startsWith('/') &&
    !rawPath.startsWith('\\') &&
    !/^[A-Za-z]:[\\/]/.test(rawPath)
  ) {
    return rawPath;
  }
  const sepRegex = usePosixSeparators ? /\/+/ : /[\\/]+/;
  const splitNonTrailing = (p: string): string[] => {
    const parts = p.split(sepRegex);
    while (parts.length > 1 && parts[parts.length - 1] === '') {
      parts.pop();
    }
    return parts;
  };
  const baseParts = splitNonTrailing(resolvedBase);
  const rawParts = splitNonTrailing(rawPath);
  if (rawParts.length === baseParts.length) {
    let allEqual = true;
    for (let i = 0; i < baseParts.length; i += 1) {
      if (baseParts[i] !== rawParts[i]) {
        allEqual = false;
        break;
      }
    }
    if (allEqual) {
      return '';
    }
  }
  let common = 0;
  const limit = Math.min(baseParts.length, rawParts.length - 1);
  while (common < limit && baseParts[common] === rawParts[common]) {
    common += 1;
  }
  if (common === 0 || (common === 1 && (baseParts[0] === '' || /^[A-Za-z]:$/.test(baseParts[0]!)))) {
    return rawPath;
  }
  return rawParts.slice(common).join('/');
}

/**
 * Single-source-of-truth colon / NTFS ADS and Windows reserved device segment guard
 * shared by `repro.ts`, `changelog.ts`, and `bench-load.ts`.
 *
 * - On `win32`: inspects both full `rawPath` and full `resolvedPath` (stripping only leading `X:` drive prefix).
 * - On non-Windows: strips shared ancestor segments from `resolvedBase` so ambient POSIX CI directories
 *   containing `:` or `aux` succeed, while rejecting user-supplied colons (including `c:/dist`) and
 *   Windows reserved device names (`CON`/`PRN`/`AUX`/`NUL`/`COM0-9`/`LPT0-9`).
 */
export function inspectPathColonAndReservedDevice(
  rawPath: string,
  resolvedPath: string,
  resolvedBase: string,
  platform: string = process.platform,
): PathHazardKind | null {
  const isWin32 = platform === 'win32';
  const rawInspect = isWin32 ? rawPath : stripSharedBasePrefix(resolvedBase, rawPath, platform);
  const resolvedInspect = isWin32
    ? resolvedPath
    : relativeForPathPlatform(platform, resolvedBase, resolvedPath);
  const hasColon = (p: string): boolean => (isWin32 ? p.replace(/^[A-Za-z]:/, '') : p).includes(':');

  if (hasColon(rawInspect)) {
    return 'raw-colon';
  }
  if (hasWindowsReservedDeviceSegment(rawInspect)) {
    return 'raw-reserved';
  }
  if (hasColon(resolvedInspect)) {
    return 'resolved-colon';
  }
  if (hasWindowsReservedDeviceSegment(resolvedInspect)) {
    return 'resolved-reserved';
  }
  return null;
}
