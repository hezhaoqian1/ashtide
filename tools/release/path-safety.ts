/// <reference path="./node-env.d.ts" />
import { relative } from 'node:path';

export const WINDOWS_DEVICE_PREFIX_REGEX = /^[\\/]{2}[?.][\\/]/;
export const WINDOWS_DRIVE_RELATIVE_REGEX = /^[A-Za-z]:(?![\\/])/;
export const WINDOWS_RESERVED_DEVICE_STEM_REGEX = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;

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
 * Strips only shared ancestor directory segments from an absolute `rawPath` relative to
 * `resolvedBase`, preserving at least the target leaf filename (`rawParts.length - 1`)
 * so benign POSIX workspaces containing `:` or reserved names (e.g. `/builds/org:ashtide`,
 * `/tmp/aux`) do not break relative/in-base/sibling targets while still catching hazardous
 * target leaves or user-supplied segments.
 */
export function stripSharedBasePrefix(resolvedBase: string, rawPath: string): string {
  if (!rawPath.startsWith('/') && !rawPath.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(rawPath)) {
    return rawPath;
  }
  const splitNonTrailing = (p: string): string[] => {
    const parts = p.split(/[\\/]+/);
    while (parts.length > 1 && parts[parts.length - 1] === '') {
      parts.pop();
    }
    return parts;
  };
  const baseParts = splitNonTrailing(resolvedBase);
  const rawParts = splitNonTrailing(rawPath);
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
  const rawInspect = isWin32 ? rawPath : stripSharedBasePrefix(resolvedBase, rawPath);
  const resolvedInspect = isWin32 ? resolvedPath : relative(resolvedBase, resolvedPath);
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
